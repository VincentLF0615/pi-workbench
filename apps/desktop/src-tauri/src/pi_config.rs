//! Read-only views of pi's own configuration files.
//!
//! The settings dialog shows what is configured without asking the user to
//! open JSON files by hand. Files are read as-is and never written here:
//! pi owns its configuration, the workbench only displays it and can hand the
//! path to the system editor.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// The configuration files the UI may read, whitelisted by name.
const KINDS: &[(&str, &str)] = &[
    ("models", "models.json"),
    ("auth", "auth.json"),
    ("settings", "settings.json"),
];

/// One pi configuration file, read for display.
#[derive(Debug, Clone, Serialize)]
pub struct PiConfigFile {
    pub kind: String,
    /// Absolute path, so the UI can hand it to the system editor.
    pub path: String,
    pub exists: bool,
    /// Parsed JSON, with key-like string values masked.
    pub value: Value,
}

/// Read one of pi's configuration files for the agent a project really uses.
///
/// A project bound to a named setup in the workbench settings gets that
/// setup's `agentDir`; anything else uses pi's default location.
pub fn read_for_project(kind: &str, project_dir: Option<&str>) -> Result<PiConfigFile, String> {
    let mut agent_dir = None;
    if let Some(project) = project_dir.map(str::trim).filter(|dir| !dir.is_empty()) {
        let settings = crate::settings::load();
        if let Some(dir) = crate::launch::matching_setup(&settings.pi_setups, Path::new(project))
            .map(|setup| setup.agent_dir.trim())
            .filter(|dir| !dir.is_empty())
        {
            agent_dir = Some(dir.to_string());
        }
    }
    read(kind, agent_dir.as_deref())
}

/// Read one of pi's configuration files.
pub fn read(kind: &str, agent_dir: Option<&str>) -> Result<PiConfigFile, String> {
    let (_, file_name) = KINDS
        .iter()
        .find(|(name, _)| *name == kind)
        .ok_or_else(|| format!("unknown config kind: {kind}"))?;
    let path = resolve_agent_dir(agent_dir)?.join(file_name);

    if !path.is_file() {
        return Ok(PiConfigFile {
            kind: kind.to_string(),
            path: path.to_string_lossy().into_owned(),
            exists: false,
            value: Value::Null,
        });
    }

    let text = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let mut value: Value = serde_json::from_str(&text)
        .map_err(|error| format!("{file_name} 不是有效的 JSON：{error}"))?;
    mask_secrets(&mut value);

    Ok(PiConfigFile {
        kind: kind.to_string(),
        path: path.to_string_lossy().into_owned(),
        exists: true,
        value,
    })
}

/// Where pi's configuration lives: an explicit setup's agent directory, the
/// `PI_CODING_AGENT_DIR` environment variable, or the default home location.
fn resolve_agent_dir(explicit: Option<&str>) -> Result<PathBuf, String> {
    let dir = match explicit.map(str::trim).filter(|dir| !dir.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => match std::env::var_os("PI_CODING_AGENT_DIR") {
            Some(dir) if !dir.is_empty() => PathBuf::from(dir),
            _ => {
                let home = std::env::var_os("USERPROFILE")
                    .or_else(|| std::env::var_os("HOME"))
                    .ok_or_else(|| "no home directory".to_string())?;
                Path::new(&home).join(".pi").join("agent")
            }
        },
    };
    if !dir.is_dir() {
        return Err(format!("pi agent 目录不存在：{}", dir.display()));
    }
    Ok(dir)
}

/// Replace key-like string values with their last four characters.
///
/// `models.json` carries an `apiKey` per provider and `auth.json` holds
/// tokens, so this runs on every file: a masked value is useless to an
/// observer of the settings UI and still recognizable to its owner.
fn mask_secrets(value: &mut Value) {
    const SECRET_MARKERS: &[&str] = &[
        "key",
        "token",
        "secret",
        "password",
        "passwd",
        "authorization",
        "cookie",
        "credential",
        "signature",
    ];

    match value {
        Value::Object(map) => {
            for (key, item) in map.iter_mut() {
                let lower = key.to_ascii_lowercase();
                let secret_like = SECRET_MARKERS.iter().any(|marker| lower.contains(marker));
                if secret_like && item.is_string() {
                    *item = Value::String(masked(item.as_str().unwrap_or_default()));
                } else {
                    mask_secrets(item);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(mask_secrets),
        _ => {}
    }
}

fn masked(text: &str) -> String {
    let tail: String = text
        .chars()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("••••{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A scratch "agent directory" with hand-written config files.
    fn scratch_agent_dir(name: &str) -> std::path::PathBuf {
        let dir = Path::new(&std::env::var("LOCALAPPDATA").unwrap())
            .join("pi-workbench-test")
            .join(name);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create scratch agent dir");
        dir
    }

    #[test]
    fn reads_models_and_masks_keys() {
        let dir = scratch_agent_dir("pi-config");
        std::fs::write(
            dir.join("models.json"),
            r#"{"providers":{"acme":{"apiKey":"sk-super-secret-1234","models":[{"id":"m1"}]}}}"#,
        )
        .unwrap();

        let file = read("models", Some(dir.to_string_lossy().as_ref())).unwrap();
        assert!(file.exists);
        let key = file.value["providers"]["acme"]["apiKey"].as_str().unwrap();
        assert_eq!(key, "••••1234");
        assert_eq!(
            file.value["providers"]["acme"]["models"]
                .as_array()
                .unwrap()
                .len(),
            1
        );

        // Unknown kinds and directories outside the whitelist are refused.
        assert!(read("trust", None).is_err());
        assert!(read("models", Some("Z:\\does-not-exist")).is_err());

        // Custom `headers` and nested tokens are masked too, whatever the
        // provider calls them; plain fields stay readable.
        std::fs::write(
            dir.join("auth.json"),
            r#"{"acme":{"type":"api_key","key":"abcdefgh1234","headers":{"Authorization":"Bearer xyz"}}}"#,
        )
        .unwrap();
        let auth = read("auth", Some(dir.to_string_lossy().as_ref())).unwrap();
        assert_eq!(auth.value["acme"]["key"], "••••1234");
        assert_eq!(auth.value["acme"]["headers"]["Authorization"], "•••• xyz");
        assert_eq!(auth.value["acme"]["type"], "api_key");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_file_reports_exists_false_instead_of_an_error() {
        let dir = scratch_agent_dir("pi-config-empty");
        let file = read("settings", Some(dir.to_string_lossy().as_ref())).unwrap();
        assert!(!file.exists);
        assert!(file.value.is_null());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn invalid_json_names_the_file() {
        let dir = scratch_agent_dir("pi-config-broken");
        std::fs::write(dir.join("auth.json"), "{not json").unwrap();
        let error = read("auth", Some(dir.to_string_lossy().as_ref())).unwrap_err();
        assert!(error.contains("auth.json"), "got: {error}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
