//! Project terminals backed by a native PTY. The shell is a local process in
//! the project directory; nothing is sent to pi.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

const MAX_TERMINALS: usize = 6;

struct TerminalHandle {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
}

/// Live terminals keyed by the id the frontend holds.
pub struct TerminalState {
    inner: Mutex<HashMap<String, Arc<TerminalHandle>>>,
    next: AtomicU64,
}

impl Default for TerminalState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub id: String,
    pub cwd: String,
    pub shell: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalChunk {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExit {
    id: String,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        for candidate in ["pwsh.exe", "powershell.exe", "cmd.exe"] {
            if which(candidate) {
                return candidate.to_string();
            }
        }
        "cmd.exe".to_string()
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    }
}

#[cfg(windows)]
fn which(name: &str) -> bool {
    std::env::var_os("PATH")
        .map(|paths| {
            std::env::split_paths(&paths).any(|dir| dir.join(name).is_file())
        })
        .unwrap_or(false)
}

impl TerminalState {
    pub fn open(
        &self,
        app: AppHandle,
        cwd: &Path,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        if !cwd.is_dir() {
            return Err(format!("not a directory: {}", cwd.display()));
        }
        {
            let registry = lock(&self.inner);
            if registry.len() >= MAX_TERMINALS {
                return Err("终端数量已达上限，请先关闭一个".to_string());
            }
        }

        let size = PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|error| error.to_string())?;
        let shell = default_shell();
        let mut command = CommandBuilder::new(&shell);
        command.cwd(cwd);
        #[cfg(windows)]
        if shell.eq_ignore_ascii_case("powershell.exe") || shell.eq_ignore_ascii_case("pwsh.exe") {
            command.arg("-NoLogo");
        }
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| error.to_string())?;
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| error.to_string())?;

        let id = format!("t{}", self.next.fetch_add(1, Ordering::Relaxed));
        let handle = Arc::new(TerminalHandle {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            child: Mutex::new(child),
        });
        lock(&self.inner).insert(id.clone(), Arc::clone(&handle));

        let emit_id = id.clone();
        thread::spawn(move || pump_output(app, emit_id, reader));

        Ok(TerminalInfo {
            id,
            cwd: cwd.to_string_lossy().to_string(),
            shell,
        })
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let handle = self.handle(id)?;
        let mut writer = lock(&handle.writer);
        writer
            .write_all(data.as_bytes())
            .and_then(|_| writer.flush())
            .map_err(|error| error.to_string())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let handle = self.handle(id)?;
        lock(&handle.master)
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| error.to_string())
    }

    pub fn close(&self, id: &str) -> Result<(), String> {
        let handle = lock(&self.inner)
            .remove(id)
            .ok_or_else(|| "终端已关闭".to_string())?;
        let _ = lock(&handle.child).kill();
        Ok(())
    }

    pub fn shutdown(&self) {
        let handles: Vec<_> = lock(&self.inner).drain().map(|(_, handle)| handle).collect();
        for handle in handles {
            let _ = lock(&handle.child).kill();
        }
    }

    fn handle(&self, id: &str) -> Result<Arc<TerminalHandle>, String> {
        lock(&self.inner)
            .get(id)
            .cloned()
            .ok_or_else(|| "终端已关闭".to_string())
    }
}

fn pump_output(app: AppHandle, id: String, mut reader: Box<dyn Read + Send>) {
    let mut buf = [0u8; 8192];
    let mut leftover = Vec::new();
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                leftover.extend_from_slice(&buf[..n]);
                let (data, rest) = take_utf8_prefix(&leftover);
                leftover = rest;
                if data.is_empty() {
                    continue;
                }
                let _ = app.emit(
                    "pty://data",
                    TerminalChunk {
                        id: id.clone(),
                        data,
                    },
                );
            }
            Err(_) => break,
        }
    }
    if !leftover.is_empty() {
        let data = String::from_utf8_lossy(&leftover).to_string();
        let _ = app.emit(
            "pty://data",
            TerminalChunk {
                id: id.clone(),
                data,
            },
        );
    }
    let _ = app.emit("pty://exit", TerminalExit { id });
}

/// Split a byte buffer into the longest valid UTF-8 prefix and a leftover tail.
/// A truncated multi-byte sequence is kept for the next read.
fn take_utf8_prefix(bytes: &[u8]) -> (String, Vec<u8>) {
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_string(), Vec::new()),
        Err(error) => {
            let valid = error.valid_up_to();
            if valid == 0 {
                if let Some(invalid) = error.error_len() {
                    let mut rest = bytes[invalid..].to_vec();
                    let mut data = "\u{FFFD}".to_string();
                    let (more, leftover) = take_utf8_prefix(&rest);
                    data.push_str(&more);
                    rest = leftover;
                    return (data, rest);
                }
                return (String::new(), bytes.to_vec());
            }
            (
                std::str::from_utf8(&bytes[..valid])
                    .unwrap_or("")
                    .to_string(),
                bytes[valid..].to_vec(),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_shell_is_not_empty() {
        assert!(!default_shell().is_empty());
    }

    #[test]
    fn missing_working_directory_is_not_a_dir() {
        let missing = std::env::temp_dir().join(format!(
            "pi-workbench-missing-pty-{}",
            std::process::id()
        ));
        assert!(!missing.is_dir());
    }

    #[test]
    fn utf8_prefix_keeps_a_split_character() {
        let (text, rest) = take_utf8_prefix(&[b'A', 0xE4, 0xB8]);
        assert_eq!(text, "A");
        assert_eq!(rest, vec![0xE4, 0xB8]);
        let mut joined = rest;
        joined.push(0xAD);
        let (text, rest) = take_utf8_prefix(&joined);
        assert_eq!(text, "中");
        assert!(rest.is_empty());
    }
}
