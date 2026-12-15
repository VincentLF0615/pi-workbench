//! The small extension Pi Workbench passes with `--extension` on every spawn.
//! Pi's RPC protocol still cannot move the session leaf; this file is the
//! supported way in.

use std::path::PathBuf;

const SOURCE: &str = include_str!("../extensions/pi-workbench-bridge.ts");

/// Write the bridge next to the settings file when its contents changed, and
/// return the `--extension` arguments. A failure leaves those arguments empty
/// so an existing session can still open; navigation then explains the gap.
pub fn extension_args() -> Vec<String> {
    match ensure() {
        Ok(path) => vec!["--extension".into(), path.to_string_lossy().into_owned()],
        Err(error) => {
            eprintln!("pi-workbench bridge extension unavailable: {error}");
            Vec::new()
        }
    }
}

fn ensure() -> Result<PathBuf, String> {
    let settings = crate::settings::settings_path().ok_or("没有可写的设置目录")?;
    let dir = settings
        .parent()
        .ok_or("没有可写的设置目录")?
        .join("extensions");
    let path = dir.join("pi-workbench-bridge.ts");
    if std::fs::read_to_string(&path).ok().as_deref() != Some(SOURCE) {
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        std::fs::write(&path, SOURCE).map_err(|error| error.to_string())?;
    }
    Ok(path)
}
