//! The small extension Pi Workbench passes with `--extension` when the pi
//! installation about to be spawned can load it.
//! Pi's RPC protocol still cannot move the session leaf; this file is the
//! supported way in.

use std::path::{Path, PathBuf};

use pi_rpc::discover::{LaunchKind, LaunchSpec};

const SOURCE: &str = include_str!("../extensions/pi-workbench-bridge.ts");

/// Write the bridge next to the settings file when its contents changed, and
/// return the `--extension` arguments. A failure leaves those arguments empty
/// so an existing session can still open; navigation then explains the gap.
/// `spec` is the pi installation about to be spawned: a copy that cannot load
/// extensions must not receive the bridge, because pi exits on startup when
/// an extension fails to load.
pub fn extension_args(spec: Option<&LaunchSpec>) -> Vec<String> {
    if spec.is_some_and(|spec| !supports_extensions(spec)) {
        return Vec::new();
    }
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

/// Whether this pi installation can load the bridge. Loading any extension
/// requires the runtime module `jiti`; the slim copies Workbench ships
/// (bundled and self-managed) omit it, and pi exits on startup when an
/// extension fails to load. Ask node itself, from the directories pi would
/// resolve from, so hoisted and nested layouts alike answer faithfully.
fn supports_extensions(spec: &LaunchSpec) -> bool {
    let LaunchKind::NodeLauncher { node, launcher } = &spec.kind else {
        // Native executables and shims come from complete installs.
        return true;
    };
    let dirs = probe_dirs(launcher);
    probe_jiti(node, &dirs)
}

/// Directories to resolve `jiti` from, in priority order.
fn probe_dirs(launcher: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(parent) = launcher.parent() {
        dirs.push(parent.to_path_buf());
    }
    // The official installer's launcher lives in `<agent>/bin` but starts a
    // package under `<agent>/install/releases/<version>/node_modules/...`;
    // mirror its resolution so a full install is never mistaken for a slim
    // copy just because the launcher sits outside the package.
    if launcher
        .file_name()
        .is_some_and(|name| name == "pi-launcher.js")
        && let Some(agent) = launcher.parent().and_then(|bin| bin.parent())
    {
        let install = agent.join("install");
        if let Ok(version) = std::fs::read_to_string(install.join("current-version")) {
            let version = version.trim();
            let safe = !version.is_empty()
                && version
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'));
            if safe {
                dirs.push(
                    install
                        .join("releases")
                        .join(version)
                        .join("node_modules")
                        .join("@earendil-works")
                        .join("pi-coding-agent"),
                );
            }
        }
    }
    dirs
}

/// One short-lived `node -e` per session open; session startup already spawns
/// node + pi, so the extra round trip is small next to it. A probe that cannot
/// run keeps the historical behavior (pass the bridge) rather than silently
/// dropping a feature on a machine where the probe itself is broken.
fn probe_jiti(node: &Path, dirs: &[PathBuf]) -> bool {
    const SCRIPT: &str = "for (const d of process.argv.slice(1)) { try { \
         require.resolve('jiti', { paths: [d] }); process.stdout.write('1'); \
         process.exit(0); } catch {} } process.stdout.write('0');";
    let mut command = std::process::Command::new(node);
    command.arg("-e").arg(SCRIPT);
    for dir in dirs {
        command.arg(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    match command.output() {
        Ok(output) => !output.stdout.starts_with(b"0"),
        Err(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_and_shim_installs_keep_the_bridge() {
        let exe = LaunchSpec {
            kind: LaunchKind::Executable(PathBuf::from("C:\\pi\\pi.exe")),
            source: "PATH (C:\\pi\\pi.exe)".into(),
        };
        assert!(supports_extensions(&exe));
        let shim = LaunchSpec {
            kind: LaunchKind::CmdScript(PathBuf::from("C:\\npm\\pi.cmd")),
            source: "npm global (C:\\npm\\pi.cmd)".into(),
        };
        assert!(supports_extensions(&shim));
    }

    #[test]
    fn slim_copy_probes_from_the_launcher_directory() {
        let launcher = PathBuf::from("C:\\pi\\current\\dist\\bundle\\cli.js");
        assert_eq!(
            probe_dirs(&launcher),
            vec![PathBuf::from("C:\\pi\\current\\dist\\bundle")]
        );
    }

    #[test]
    fn official_launcher_also_probes_the_active_release_package() {
        let dir = tempfile::tempdir().unwrap();
        let agent = dir.path();
        let bin = agent.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let launcher = bin.join("pi-launcher.js");
        std::fs::write(&launcher, "// launcher").unwrap();
        let install = agent.join("install");
        std::fs::create_dir_all(&install).unwrap();
        std::fs::write(install.join("current-version"), "1.11.0\n").unwrap();

        let dirs = probe_dirs(&launcher);
        assert_eq!(dirs.len(), 2);
        assert_eq!(dirs[0], bin);
        assert_eq!(
            dirs[1],
            install
                .join("releases")
                .join("1.11.0")
                .join("node_modules")
                .join("@earendil-works")
                .join("pi-coding-agent")
        );
    }

    #[test]
    fn official_launcher_with_an_unsafe_version_probes_only_itself() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let launcher = bin.join("pi-launcher.js");
        std::fs::write(&launcher, "// launcher").unwrap();
        let install = dir.path().join("install");
        std::fs::create_dir_all(&install).unwrap();
        std::fs::write(install.join("current-version"), "..\\escape").unwrap();
        assert_eq!(probe_dirs(&launcher), vec![bin]);
    }

    /// Exercise the real probe against this machine's node: a directory with
    /// a local `node_modules/jiti` resolves, an isolated empty one does not.
    /// Skipped when node is unavailable or the temp tree is not isolated.
    #[test]
    fn probe_resolves_jiti_like_node_does() {
        let Some(node) = pi_rpc::discover::resolve_node() else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let with_jiti = dir.path().join("with");
        std::fs::create_dir_all(with_jiti.join("node_modules").join("jiti")).unwrap();
        std::fs::write(
            with_jiti
                .join("node_modules")
                .join("jiti")
                .join("package.json"),
            r#"{"name":"jiti","version":"2.7.0","main":"index.js"}"#,
        )
        .unwrap();
        std::fs::write(
            with_jiti.join("node_modules").join("jiti").join("index.js"),
            "module.exports = {};",
        )
        .unwrap();
        assert!(probe_jiti(&node, &[with_jiti]));

        let without = dir.path().join("without");
        std::fs::create_dir_all(&without).unwrap();
        // Only meaningful when no stray jiti sits above the temp directory.
        if !probe_jiti(&node, &[dir.path().to_path_buf()]) {
            assert!(!probe_jiti(&node, &[without]));
        }
    }
}
