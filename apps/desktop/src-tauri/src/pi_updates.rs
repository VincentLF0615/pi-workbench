//! Workbench-owned Pi updates. Official installs and explicit paths stay untouched.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use flate2::read::GzDecoder;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha512};
use tar::Archive;
use tauri::{Emitter, Manager};

const PACKAGE: &str = "@earendil-works/pi-coding-agent";
const REGISTRY: &str = "https://registry.npmjs.org/@earendil-works%2Fpi-coding-agent/latest";
const CHECK_INTERVAL_SECS: u64 = 24 * 60 * 60;
const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiUpdateStatus {
    pub enabled: bool,
    pub managed: bool,
    /// True when the active pi belongs to the user (official install, PATH or
    /// npm global). The workbench detects updates but never rewrites it.
    pub external: bool,
    pub source: String,
    pub current_version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub downloaded: bool,
    pub phase: String,
    pub last_checked_at: Option<u64>,
    pub message: Option<String>,
}

pub struct PiUpdateState {
    inner: Mutex<PiUpdateStatus>,
}

impl PiUpdateState {
    fn new(status: PiUpdateStatus) -> Self {
        Self {
            inner: Mutex::new(status),
        }
    }

    pub fn get(&self) -> PiUpdateStatus {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub(crate) fn patch(&self, patch: impl FnOnce(&mut PiUpdateStatus)) {
        let mut status = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        patch(&mut status);
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.patch(|status| status.enabled = enabled);
    }
}

/// Push the current status to every open window so the toolbar can follow
/// background checks without polling.
pub fn emit_status(app: &tauri::AppHandle, state: &PiUpdateState) {
    let _ = app.emit("pi-workbench:pi-update-status", state.get());
}

#[cfg(test)]
fn test_state() -> PiUpdateState {
    PiUpdateState::new(PiUpdateStatus {
        enabled: true,
        managed: true,
        external: false,
        source: "Pi Workbench managed".into(),
        current_version: None,
        latest_version: None,
        update_available: false,
        downloaded: false,
        phase: "idle".into(),
        last_checked_at: None,
        message: None,
    })
}

pub(crate) fn externally_managed(source: &str) -> bool {
    !(source.starts_with("Pi Workbench managed")
        || source.starts_with("bundled")
        || source == "未发现 Pi")
}

#[derive(Debug)]
struct Release {
    version: String,
    url: String,
    integrity: String,
}

pub fn managed_root() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("PI_WORKBENCH_MANAGED_PI_DIR") {
        return Ok(PathBuf::from(path));
    }
    let local = std::env::var_os("LOCALAPPDATA").ok_or("找不到 LOCALAPPDATA，无法托管 Pi")?;
    Ok(PathBuf::from(local).join("pi-workbench").join("pi"))
}

pub fn initialize(app: tauri::AppHandle) {
    let (source, managed, external, current_version) = current_install();
    let enabled = crate::settings::load().auto_update_pi;
    let state = Arc::new(PiUpdateState::new(PiUpdateStatus {
        enabled,
        managed,
        external,
        source: source.clone(),
        current_version,
        latest_version: None,
        update_available: false,
        downloaded: false,
        phase: "idle".into(),
        last_checked_at: None,
        message: external
            .then(|| "当前 Pi 由本机安装或显式路径管理，工作台只检查更新，不会替换它".to_string()),
    }));
    app.manage(Arc::clone(&state));

    // No pi at all (or only the installer's bundled copy): bootstrap the
    // verified workbench-managed release even when periodic checks were turned
    // off, because otherwise the workbench cannot start a session at all.
    let bootstrap = !external
        && pi_rpc::discover::workbench_cli().is_none()
        && pi_rpc::discover::resolve_node().is_some();
    if enabled || bootstrap {
        tauri::async_runtime::spawn(async move {
            // Let initial project/session restoration win the first IPC turns.
            let delay = if bootstrap { 800 } else { 2_000 };
            tokio::time::sleep(Duration::from_millis(delay)).await;
            let _ = run(app, state, false).await;
        });
    }
}

/// Re-read the active pi installation after an external install/update finished.
pub fn reconcile(app: &tauri::AppHandle, state: &PiUpdateState) -> PiUpdateStatus {
    let (source, managed, external, current_version) = current_install();
    state.patch(|status| {
        status.source = source;
        status.managed = managed;
        status.external = external;
        status.current_version = current_version;
    });
    emit_status(app, state);
    state.get()
}

fn current_install() -> (String, bool, bool, Option<String>) {
    let spec = pi_rpc::discover::discover(None).ok();
    let source = spec
        .as_ref()
        .map(|spec| spec.source.clone())
        .unwrap_or_else(|| "未发现 Pi".into());
    let managed = source.starts_with("Pi Workbench managed");
    let external = externally_managed(&source);
    let current_version = if managed {
        installed_version(&managed_root().unwrap_or_default())
            .or_else(|| crate::commands::version_of(spec.as_ref()))
    } else {
        crate::commands::version_of(spec.as_ref())
    };
    (source, managed, external, current_version)
}

pub async fn run(
    app: tauri::AppHandle,
    state: Arc<PiUpdateState>,
    manual: bool,
) -> Result<PiUpdateStatus, String> {
    let (current_hint, external) = {
        let mut status = state
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let bootstrapping = !status.external && pi_rpc::discover::workbench_cli().is_none();
        if !manual && !status.enabled && !bootstrapping {
            return Ok(status.clone());
        }
        if matches!(
            status.phase.as_str(),
            "checking" | "downloading" | "installing"
        ) {
            return Err("Pi 更新任务已在运行".into());
        }
        status.phase = "checking".into();
        status.downloaded = false;
        status.message = None;
        (status.current_version.clone(), status.external)
    };
    emit_status(&app, &state);

    let result = tauri::async_runtime::spawn_blocking({
        let state = Arc::clone(&state);
        let app = app.clone();
        move || update_blocking(&state, manual, current_hint, external, Some(&app))
    })
    .await;
    let result = match result {
        Ok(result) => result,
        Err(error) => {
            let message = error.to_string();
            state.patch(|status| {
                status.phase = "error".into();
                status.message = Some(message.clone());
            });
            emit_status(&app, &state);
            return Err(message);
        }
    };

    match result {
        Ok(updated) => {
            let downloaded = state.get().downloaded;
            let install = crate::commands::discover_pi_blocking();
            state.patch(|status| {
                status.phase = "idle".into();
                status.last_checked_at = Some(now());
                status.message = updated;
                status.managed = install
                    .source
                    .as_deref()
                    .is_some_and(|source| source.starts_with("Pi Workbench managed"));
                status.external = install.source.as_deref().is_some_and(externally_managed);
                status.current_version = install.version;
                status.source = install.source.unwrap_or(status.source.clone());
            });
            emit_status(&app, &state);
            if downloaded {
                let _ = app.emit("pi-workbench:pi-updated", ());
            }
            Ok(state.get())
        }
        Err(error) => {
            state.patch(|status| {
                status.phase = "error".into();
                status.last_checked_at = Some(now());
                status.message = Some(error.clone());
            });
            emit_status(&app, &state);
            Err(error)
        }
    }
}

fn update_blocking(
    state: &PiUpdateState,
    manual: bool,
    current_hint: Option<String>,
    external: bool,
    app: Option<&tauri::AppHandle>,
) -> Result<Option<String>, String> {
    let root = managed_root()?;
    update_blocking_at(state, manual, &root, current_hint, external, app)
}

fn update_blocking_at(
    state: &PiUpdateState,
    manual: bool,
    root: &Path,
    current_hint: Option<String>,
    external: bool,
    app: Option<&tauri::AppHandle>,
) -> Result<Option<String>, String> {
    state.patch(|status| status.downloaded = false);
    let root = root.to_path_buf();
    let metadata = last_check_path(&root);
    let managed_current = installed_version(&root);
    // Never let yesterday's timestamp hide a missing installation: after a
    // fresh install (or a failed download) the first launch must bootstrap.
    let bootstrap = current_hint.is_none() || (!external && managed_current.is_none());
    if !manual && !bootstrap && !should_check(&metadata) {
        state.patch(|status| {
            status.message = Some("今日已检查，将在下次启动时再次检查".into());
        });
        if let Some(app) = app {
            emit_status(app, state);
        }
        return Ok(None);
    }

    let client = reqwest::blocking::Client::builder()
        .user_agent(concat!("pi-workbench/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(120))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| error.to_string())?;
    let release = latest_release(&client)?;
    let current = if external {
        current_hint.clone()
    } else {
        managed_current.clone().or(current_hint.clone())
    };
    // Metadata is checked for every install source. Only the download step is
    // restricted to workbench-owned (or bundled/absent) installations.
    let complete = managed_current.is_some()
        && ["dist/bundle/cli.js", "dist/cli.js", "dist/rpc-entry.js"]
            .iter()
            .all(|entry| root.join("current").join(entry).is_file());
    let plan = plan_update(&release.version, current.as_deref(), external, complete);
    let update_available = plan.update_available;
    let newer = plan.download;
    state.patch(|status| {
        status.latest_version = Some(release.version.clone());
        status.update_available = update_available;
    });
    if let Some(app) = app {
        emit_status(app, state);
    }

    if external {
        save_last_check(&metadata)?;
        return Ok(Some(if update_available {
            format!(
                "发现 Pi 新版本 {}（当前 {}）· 可在设置中运行 pi update 更新",
                release.version,
                current.as_deref().unwrap_or("未知")
            )
        } else {
            format!(
                "Pi 当前已是最新版本 {}（npm latest：{}）",
                current.as_deref().unwrap_or("未知"),
                release.version
            )
        }));
    }

    if !newer {
        save_last_check(&metadata)?;
        return Ok(Some(format!(
            "Pi 当前版本 {} 无需更新（npm latest：{}）",
            current.as_deref().unwrap_or("未知"),
            release.version
        )));
    }
    if pi_rpc::discover::resolve_node().is_none() {
        return Err("自动更新需要 Node.js 22.19 或更新版本；仍可使用安装包内置 Pi".into());
    }

    state.patch(|status| status.phase = "downloading".into());
    if let Some(app) = app {
        emit_status(app, state);
    }
    let archive = download(&client, &release)?;
    let parent = root.parent().ok_or("Pi 托管目录无效")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let staging = tempfile::Builder::new()
        .prefix(".pi-update-")
        .tempdir_in(parent)
        .map_err(|error| error.to_string())?;
    unpack_verified(&archive, staging.path(), &release)?;
    ensure_license(&client, staging.path(), &release.version)?;
    verify_runtime(staging.path(), &release.version)?;
    activate(&root, staging.path())?;
    save_last_check(&metadata)?;
    state.patch(|status| {
        status.downloaded = true;
        status.update_available = false;
        status.current_version = Some(release.version.clone());
    });
    if let Some(app) = app {
        emit_status(app, state);
    }
    Ok(Some(format!(
        "Pi 已更新到 {}，新会话将使用新版本",
        release.version
    )))
}

fn is_newer(latest: &str, current: Option<&str>) -> bool {
    current.is_none_or(|current| {
        semver::Version::parse(current)
            .map(|current| semver::Version::parse(latest).is_ok_and(|latest| latest > current))
            .unwrap_or(true)
    })
}

#[derive(Debug, PartialEq, Eq)]
struct UpdatePlan {
    /// A newer published version exists, even for external installs.
    update_available: bool,
    /// Only workbench-owned/bundled/absent installs are downloaded.
    download: bool,
}

fn plan_update(latest: &str, current: Option<&str>, external: bool, complete: bool) -> UpdatePlan {
    let update_available = is_newer(latest, current);
    UpdatePlan {
        update_available,
        download: !external && (update_available || !complete),
    }
}

/// Start the official installer in its own console. The installer is
/// interactive, so callers must not wait for it on the UI thread.
pub fn spawn_official_installer() -> Result<std::process::Child, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                "irm https://pi.dev/install.ps1 | iex",
            ])
            .creation_flags(0x0000_0010)
            .spawn()
            .map_err(|error| format!("无法启动官网安装程序：{error}"))
    }
    #[cfg(not(windows))]
    {
        Err("官网安装入口目前仅支持 Windows".into())
    }
}

/// Run `pi update` in its own console for an external official installation.
/// The workbench never rewrites those files itself. The console closes when
/// pi's updater exits; the watcher then refreshes the detected version.
pub fn spawn_external_update(
    spec: &pi_rpc::discover::LaunchSpec,
) -> Result<std::process::Child, String> {
    let (program, prefix) = spec.program();
    let mut command = Command::new(program);
    command.args(prefix).arg("update");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0000_0010);
    }
    command
        .spawn()
        .map_err(|error| format!("无法启动 pi update：{error}"))
}

fn latest_release(client: &reqwest::blocking::Client) -> Result<Release, String> {
    let document: Value = client
        .get(REGISTRY)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .and_then(|response| response.json())
        .map_err(|error| format!("无法查询 npm 上的 Pi 版本：{error}"))?;
    let version = document
        .get("version")
        .and_then(Value::as_str)
        .ok_or("npm 响应缺少 latest 版本")?;
    if semver::Version::parse(version).is_err() {
        return Err(format!("npm 返回了无效的 Pi 版本：{version}"));
    }
    let release = &document;
    if release.get("name").and_then(Value::as_str) != Some(PACKAGE) {
        return Err("npm 响应中的包名不匹配".into());
    }
    let url = release
        .pointer("/dist/tarball")
        .and_then(Value::as_str)
        .filter(|url| url.starts_with("https://registry.npmjs.org/"))
        .ok_or("npm 响应缺少可信的 tarball 地址")?
        .to_owned();
    let integrity = release
        .pointer("/dist/integrity")
        .and_then(Value::as_str)
        .filter(|integrity| integrity.starts_with("sha512-"))
        .ok_or("npm 响应缺少 SHA-512 完整性信息")?
        .to_owned();
    Ok(Release {
        version: version.to_owned(),
        url,
        integrity,
    })
}

fn download(client: &reqwest::blocking::Client, release: &Release) -> Result<Vec<u8>, String> {
    let mut response = client
        .get(&release.url)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|error| format!("下载 Pi {} 失败：{error}", release.version))?;
    if response
        .content_length()
        .is_some_and(|size| size > MAX_ARCHIVE_BYTES)
    {
        return Err("Pi 安装包超过 64 MiB 安全上限".into());
    }
    let mut bytes = Vec::new();
    response
        .by_ref()
        .take(MAX_ARCHIVE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_ARCHIVE_BYTES {
        return Err("Pi 安装包超过 64 MiB 安全上限".into());
    }
    let expected = base64::engine::general_purpose::STANDARD
        .decode(&release.integrity[7..])
        .map_err(|_| "npm 的 SHA-512 完整性信息无效")?;
    let actual = Sha512::digest(&bytes);
    if actual.as_slice() != expected.as_slice() {
        return Err("Pi 安装包 SHA-512 校验失败，未安装任何文件".into());
    }
    Ok(bytes)
}

fn unpack_verified(bytes: &[u8], destination: &Path, release: &Release) -> Result<(), String> {
    let mut archive = Archive::new(GzDecoder::new(bytes));
    let mut package_json = None;
    let mut license = None;
    let mut entry_points = 0;
    let mut unpacked_bytes = 0_u64;
    let entries = archive.entries().map_err(|error| error.to_string())?;
    for entry in entries {
        let mut entry = entry.map_err(|error| error.to_string())?;
        if entry.size() > MAX_ARCHIVE_BYTES {
            return Err("Pi 压缩包包含异常大的文件".into());
        }
        unpacked_bytes = unpacked_bytes.saturating_add(entry.size());
        if unpacked_bytes > MAX_UNPACKED_BYTES {
            return Err("Pi 解压内容超过 256 MiB 安全上限".into());
        }
        let path = entry
            .path()
            .map_err(|error| error.to_string())?
            .into_owned();
        if !path.starts_with("package/")
            || path.components().any(|part| {
                matches!(
                    part,
                    Component::ParentDir | Component::RootDir | Component::Prefix(_)
                )
            })
        {
            return Err("Pi 压缩包包含不安全的路径".into());
        }
        let relative = path.strip_prefix("package").unwrap();
        let is_entry = matches!(
            relative.to_str(),
            Some("dist/bundle/cli.js" | "dist/cli.js" | "dist/rpc-entry.js")
        );
        let is_bundle = relative.starts_with("dist/bundle");
        let is_manifest = relative == Path::new("package.json");
        let is_license = matches!(
            relative.file_name().and_then(|name| name.to_str()),
            Some("LICENSE" | "LICENSE.txt" | "LICENSE.md")
        );
        if !(is_entry || is_bundle || is_manifest || is_license) {
            continue;
        }
        if !entry.header().entry_type().is_file() {
            if is_entry || is_manifest {
                return Err("Pi 压缩包的入口不是普通文件".into());
            }
            continue;
        }
        let target = destination.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut file = File::create(&target).map_err(|error| error.to_string())?;
        std::io::copy(&mut entry.by_ref().take(MAX_ARCHIVE_BYTES + 1), &mut file)
            .map_err(|error| error.to_string())?;
        if is_entry {
            entry_points += 1;
        }
        if is_manifest {
            package_json = Some(target.clone());
        }
        if is_license {
            license = Some(target);
        }
    }
    if entry_points != 3 {
        return Err("Pi 压缩包缺少必需的运行入口".into());
    }
    let manifest: Value = serde_json::from_str(
        &fs::read_to_string(package_json.ok_or("Pi 压缩包缺少 package.json")?)
            .map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    if manifest.get("name").and_then(Value::as_str) != Some(PACKAGE)
        || manifest.get("version").and_then(Value::as_str) != Some(release.version.as_str())
    {
        return Err("Pi 包名或版本与 npm 元数据不匹配".into());
    }
    if let Some(license) = license {
        fs::copy(license, destination.join("LICENSE")).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn ensure_license(
    client: &reqwest::blocking::Client,
    package: &Path,
    version: &str,
) -> Result<(), String> {
    let path = package.join("LICENSE");
    if path.is_file() {
        return Ok(());
    }
    let text = client
        .get(format!(
            "https://raw.githubusercontent.com/earendil-works/pi/v{version}/LICENSE"
        ))
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .and_then(|response| response.text())
        .map_err(|error| format!("无法取得 Pi {version} 的 MIT 许可证：{error}"))?;
    if text.len() > 1024 * 1024 || !text.contains("MIT License") {
        return Err("Pi 许可证响应未通过校验".into());
    }
    fs::write(path, text).map_err(|error| error.to_string())
}

fn verify_runtime(package: &Path, version: &str) -> Result<(), String> {
    let cli = package.join("dist/bundle/cli.js");
    let node = pi_rpc::discover::resolve_node().ok_or("找不到 Node.js")?;
    let mut command = Command::new(node);
    command
        .arg(cli)
        .arg("--version")
        .current_dir(package)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    loop {
        if child
            .try_wait()
            .map_err(|error| error.to_string())?
            .is_some()
        {
            break;
        }
        if std::time::Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("新版 Pi 启动校验超时".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let output = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "新版 Pi 启动校验失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let actual = String::from_utf8_lossy(&output.stdout);
    if actual.trim().trim_start_matches("pi ") != version {
        return Err(format!("新版 Pi 版本校验失败：{}", actual.trim()));
    }
    Ok(())
}

fn activate(root: &Path, staged: &Path) -> Result<(), String> {
    validate_managed_root(root)?;
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let next = root.join("next");
    if next.exists() {
        fs::remove_dir_all(&next).map_err(|error| error.to_string())?;
    }
    fs::rename(staged, &next).map_err(|error| error.to_string())?;

    let previous = root.join("previous");
    let current = root.join("current");
    if previous.exists() {
        fs::remove_dir_all(&previous).map_err(|error| error.to_string())?;
    }
    if current.exists() {
        fs::rename(&current, &previous).map_err(|error| error.to_string())?;
    }
    if let Err(error) = fs::rename(&next, &current) {
        if previous.exists() && !current.exists() {
            let _ = fs::rename(&previous, &current);
        }
        return Err(format!("无法切换 Pi 版本，已保留原版本：{error}"));
    }
    Ok(())
}

fn validate_managed_root(root: &Path) -> Result<(), String> {
    if root.as_os_str().is_empty() || root.parent().is_none() {
        return Err("Pi 托管目录无效".into());
    }
    for name in ["current", "previous", "next"] {
        let path = root.join(name);
        if fs::symlink_metadata(&path)
            .is_ok_and(|metadata| metadata.file_type().is_symlink() || !metadata.is_dir())
        {
            return Err(format!("Pi 托管目录包含不安全的 {} 路径", path.display()));
        }
    }
    Ok(())
}

fn installed_version(root: &Path) -> Option<String> {
    let manifest = root.join("current/package.json");
    let value: Value = serde_json::from_str(&fs::read_to_string(manifest).ok()?).ok()?;
    (value.get("name").and_then(Value::as_str) == Some(PACKAGE))
        .then(|| value.get("version")?.as_str().map(str::to_owned))
        .flatten()
}

fn last_check_path(root: &Path) -> PathBuf {
    root.join("last-check.json")
}

fn should_check(path: &Path) -> bool {
    let Ok(value) = fs::read_to_string(path)
        .and_then(|text| serde_json::from_str::<Value>(&text).map_err(std::io::Error::other))
    else {
        return true;
    };
    let Some(timestamp) = value.get("checkedAt").and_then(Value::as_u64) else {
        return true;
    };
    now().saturating_sub(timestamp) >= CHECK_INTERVAL_SECS
}

fn save_last_check(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temp = path.with_extension("json.tmp");
    let mut file = File::create(&temp).map_err(|error| error.to_string())?;
    file.write_all(
        serde_json::to_string(&serde_json::json!({ "checkedAt": now() }))
            .unwrap()
            .as_bytes(),
    )
    .map_err(|error| error.to_string())?;
    file.sync_all().map_err(|error| error.to_string())?;
    fs::rename(temp, path).map_err(|error| error.to_string())
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activation_retains_previous_version_until_switch_succeeds() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("pi");
        let staged = parent.path().join("staged");
        fs::create_dir_all(root.join("current")).unwrap();
        fs::create_dir_all(&staged).unwrap();
        fs::write(root.join("current/version"), "old").unwrap();
        fs::write(staged.join("version"), "new").unwrap();

        activate(&root, &staged).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("current/version")).unwrap(),
            "new"
        );
        assert_eq!(
            fs::read_to_string(root.join("previous/version")).unwrap(),
            "old"
        );
    }

    #[test]
    fn check_timestamp_throttles_background_updates() {
        let dir = tempfile::tempdir().unwrap();
        let path = last_check_path(dir.path());
        assert!(should_check(&path));
        save_last_check(&path).unwrap();
        assert!(!should_check(&path));
    }

    #[test]
    fn missing_or_corrupt_active_install_is_not_used() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(installed_version(dir.path()), None);
        fs::create_dir_all(dir.path().join("current")).unwrap();
        fs::write(dir.path().join("current/package.json"), "{}").unwrap();
        assert_eq!(installed_version(dir.path()), None);
    }

    #[test]
    fn external_install_is_never_a_workbench_update_target() {
        assert!(externally_managed("managed install (~/.pi/agent)"));
        assert!(externally_managed("PATH (pi.cmd)"));
        assert!(externally_managed("C:\\tools\\pi.js"));
        assert!(!externally_managed(
            "bundled (C:\\Program Files\\Pi Workbench)"
        ));
        assert!(!externally_managed("Pi Workbench managed (C:\\pi)"));
    }

    #[test]
    fn activation_rejects_invalid_or_non_directory_targets() {
        let parent = tempfile::tempdir().unwrap();
        assert!(activate(Path::new(""), parent.path()).is_err());
        let root = parent.path().join("pi");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("current"), "not a directory").unwrap();
        let staged = parent.path().join("staged");
        fs::create_dir_all(&staged).unwrap();
        assert!(activate(&root, &staged).is_err());
        assert_eq!(
            fs::read_to_string(root.join("current")).unwrap(),
            "not a directory"
        );
    }

    #[test]
    fn semver_comparison_detects_newer_equal_and_unknown_versions() {
        assert!(is_newer("1.10.0", Some("1.9.2")));
        assert!(is_newer("2.0.0", Some("1.99.99")));
        assert!(!is_newer("1.10.0", Some("1.10.0")));
        assert!(!is_newer("1.9.0", Some("1.10.0")));
        assert!(is_newer("1.10.0", None));
        assert!(is_newer("1.10.0", Some("not-semver")));
    }

    #[test]
    fn external_installs_detect_updates_without_downloading() {
        assert_eq!(
            plan_update("1.11.0", Some("1.10.0"), true, true),
            UpdatePlan {
                update_available: true,
                download: false
            }
        );
        assert_eq!(
            plan_update("1.10.0", Some("1.10.0"), true, false),
            UpdatePlan {
                update_available: false,
                download: false
            }
        );
        assert_eq!(
            plan_update("1.11.0", Some("1.10.0"), false, true),
            UpdatePlan {
                update_available: true,
                download: true
            }
        );
        assert_eq!(
            plan_update("1.11.0", Some("1.11.0"), false, false),
            UpdatePlan {
                update_available: false,
                download: true
            }
        );
        assert_eq!(
            plan_update("1.11.0", Some("1.11.0"), false, true),
            UpdatePlan {
                update_available: false,
                download: false
            }
        );
    }

    #[test]
    #[ignore = "downloads and verifies the real npm release"]
    fn real_npm_release_is_verified_before_activation() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("pi");
        let state = test_state();
        let message = update_blocking_at(&state, true, &root, None, false, None).unwrap();
        let status = state.get();
        assert!(status.downloaded, "{message:?}");
        assert!(root.join("current/dist/bundle/cli.js").is_file());
        assert_eq!(
            pi_rpc::discover::workbench_cli_at(&root),
            Some(root.join("current/dist/bundle/cli.js"))
        );
        assert!(root.join("current/LICENSE").is_file());
        assert!(
            verify_runtime(
                &root.join("current"),
                status.latest_version.as_deref().unwrap()
            )
            .is_ok()
        );

        let second = update_blocking_at(&state, true, &root, None, false, None).unwrap();
        assert!(second.unwrap().contains("无需更新"));
        assert!(!state.get().downloaded);
    }
}
