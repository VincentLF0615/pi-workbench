//! Tauri commands exposed to the frontend.
//!
//! Every command that talks to pi runs on a blocking thread: the pi client is
//! synchronous, and blocking the async runtime would stall other commands and
//! the event pump.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tauri::{Emitter, State};

use crate::session::{BranchResult, SessionInfo, SessionSnapshot, SessionState};
use crate::sessions;
use pi_rpc::{ImageContent, ui::UiReplyRequest};

/// Where pi was found, and whether the app can start it at all.
#[derive(Debug, Clone, serde::Serialize)]
pub struct PiInstall {
    pub found: bool,
    pub source: Option<String>,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OpenSessionRequest {
    pub project_dir: String,
    pub session_path: Option<String>,
    pub executable: Option<String>,
}

#[tauri::command]
pub async fn discover_pi() -> Result<PiInstall, String> {
    tauri::async_runtime::spawn_blocking(discover_pi_blocking)
        .await
        .map_err(|e| e.to_string())
}

pub(crate) fn discover_pi_blocking() -> PiInstall {
    match pi_rpc::discover::discover(None) {
        Ok(spec) => {
            let (program, _) = spec.program();
            let version = version_of(Some(&spec));
            PiInstall {
                found: true,
                source: Some(spec.source.clone()),
                executable: Some(program.to_string_lossy().to_string()),
                version,
                error: None,
            }
        }
        Err(error) => PiInstall {
            found: false,
            source: None,
            executable: None,
            version: None,
            error: Some(error.to_string()),
        },
    }
}

/// Read a discovered pi's version with a short lived `--version` process.
pub(crate) fn version_of(spec: Option<&pi_rpc::discover::LaunchSpec>) -> Option<String> {
    let spec = spec?;
    let (program, prefix) = spec.program();
    let mut command = std::process::Command::new(program);
    command.args(prefix);
    command.arg("--version");
    command.stdin(std::process::Stdio::null());
    command.stdout(std::process::Stdio::piped());
    command.stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command.spawn().ok()?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        if child.try_wait().ok()?.is_some() {
            break;
        }
        if std::time::Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let output = child.wait_with_output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text.lines().find(|line| !line.trim().is_empty())?;
    Some(line.trim().to_string())
}

#[tauri::command]
pub fn get_pi_update_status(
    state: State<'_, Arc<crate::pi_updates::PiUpdateState>>,
) -> crate::pi_updates::PiUpdateStatus {
    state.get()
}

#[tauri::command]
pub async fn check_pi_updates(
    app: tauri::AppHandle,
    state: State<'_, Arc<crate::pi_updates::PiUpdateState>>,
) -> Result<crate::pi_updates::PiUpdateStatus, String> {
    let state = Arc::clone(state.inner());
    crate::pi_updates::run(app, state, true).await
}

/// User explicitly asked to apply the detected update. Workbench-owned copies
/// are downloaded atomically; an official `~/.pi/agent` install is updated by
/// `pi update` in a visible terminal, never by overwriting its files here.
#[tauri::command]
pub async fn apply_pi_update(
    app: tauri::AppHandle,
    state: State<'_, Arc<crate::pi_updates::PiUpdateState>>,
) -> Result<crate::pi_updates::PiUpdateStatus, String> {
    let status = state.get();
    if status.external {
        if !status.update_available {
            let state = Arc::clone(state.inner());
            return crate::pi_updates::run(app, state, true).await;
        }
        let spec = pi_rpc::discover::discover(None).map_err(|error| error.to_string())?;
        let child = crate::pi_updates::spawn_external_update(&spec)?;
        state.patch(|status| {
            status.phase = "installing".into();
            status.message = Some("已在终端中运行 pi update，完成后会自动刷新版本".into());
        });
        crate::pi_updates::emit_status(&app, &state);
        watch_external_process(app, Arc::clone(state.inner()), child, "Pi 更新");
        return Ok(state.get());
    }
    let state = Arc::clone(state.inner());
    crate::pi_updates::run(app, state, true).await
}

/// First-run helper: fetch and run the official installer from pi.dev.
#[tauri::command]
pub async fn install_pi(
    app: tauri::AppHandle,
    state: State<'_, Arc<crate::pi_updates::PiUpdateState>>,
) -> Result<crate::pi_updates::PiUpdateStatus, String> {
    let status = state.get();
    if matches!(
        status.phase.as_str(),
        "checking" | "downloading" | "installing"
    ) {
        return Err("另一个 Pi 安装或更新任务正在运行".into());
    }
    let child = crate::pi_updates::spawn_official_installer()?;
    state.patch(|status| {
        status.phase = "installing".into();
        status.message = Some("正在从官网安装 Pi，请在弹出的终端中完成安装…".into());
    });
    crate::pi_updates::emit_status(&app, &state);
    watch_external_process(app, Arc::clone(state.inner()), child, "Pi 安装");
    Ok(state.get())
}

/// Wait for an external console process, then reconcile discovery and run a
/// metadata check so a newly installed/updated pi shows up immediately.
fn watch_external_process(
    app: tauri::AppHandle,
    state: Arc<crate::pi_updates::PiUpdateState>,
    mut child: std::process::Child,
    action: &'static str,
) {
    tauri::async_runtime::spawn(async move {
        let succeeded = tauri::async_runtime::spawn_blocking(move || child.wait())
            .await
            .is_ok_and(|result| result.is_ok_and(|status| status.success()));
        state.patch(|status| {
            status.phase = "idle".into();
            status.message = Some(if succeeded {
                format!("{action}完成，正在刷新 Pi 状态…")
            } else {
                format!("{action}未完成或已取消，可稍后重试")
            });
        });
        let status = crate::pi_updates::reconcile(&app, &state);
        if status.enabled {
            let _ = crate::pi_updates::run(app, state, true).await;
        }
    });
}

#[tauri::command]
pub async fn list_projects() -> Result<Vec<sessions::ProjectGroup>, String> {
    tauri::async_runtime::spawn_blocking(sessions::list_all)
        .await
        .map_err(|e| e.to_string())
}

/// The directory used when the user starts chatting before picking a
/// project: their home directory ("此计算机" in the empty state).
#[tauri::command]
pub fn default_project_dir() -> Result<String, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| "no home directory".to_string())?;
    Ok(home.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn list_sessions_for(project_dir: String) -> Result<Vec<sessions::SessionFile>, String> {
    tauri::async_runtime::spawn_blocking(move || sessions::sessions_for(&project_dir, None))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_sessions(state: State<'_, Arc<SessionState>>) -> Vec<SessionInfo> {
    state.info()
}

#[tauri::command]
pub async fn open_session(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    request: OpenSessionRequest,
) -> Result<SessionSnapshot, String> {
    let state = Arc::clone(state.inner());
    let project_dir = PathBuf::from(&request.project_dir);
    let session_path = request.session_path.map(PathBuf::from);
    let executable = request.executable.map(PathBuf::from);

    // Spawning blocks briefly (node startup), so keep it off the async runtime.
    // `open_snapshot` snapshots once, inside the new process: no second
    // get_state/get_messages/get_session_stats round trip here.
    tauri::async_runtime::spawn_blocking(move || {
        state.open_snapshot(Some(&app), project_dir, session_path, executable)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn close_session(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.close(&session_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_session_snapshot(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<SessionSnapshot, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.snapshot(&session_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_state(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_state()
    })
    .await
}

#[tauri::command]
pub async fn get_messages(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_messages()
    })
    .await
}

#[tauri::command]
pub async fn get_session_stats(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_session_stats()
    })
    .await
}

#[tauri::command]
pub async fn get_available_models(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        let mut catalog = client.get_available_models()?;
        crate::model_options::annotate_catalog(&mut catalog);
        Ok(catalog)
    })
    .await
}

#[tauri::command]
pub async fn configure_model(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    provider: String,
    model_id: String,
    thinking_level: String,
) -> Result<Value, String> {
    run_mut(Arc::clone(state.inner()), session_id, move |client| {
        crate::model_options::configure(client, &provider, &model_id, &thinking_level)
    })
    .await
}

#[tauri::command]
pub async fn get_commands(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_commands()
    })
    .await
}

#[tauri::command]
pub async fn get_tree(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_tree()
    })
    .await
}

#[tauri::command]
pub async fn send_prompt(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    text: String,
    images: Option<Vec<ImageContent>>,
) -> Result<Value, String> {
    let outcome = run_mut(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| {
            let images = images.unwrap_or_default();
            validate_model_images(client, &images)?;
            client.prompt_with_images(text, &images)
        },
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

#[tauri::command]
pub async fn steer(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    text: String,
    images: Option<Vec<ImageContent>>,
) -> Result<Value, String> {
    let outcome = run_mut(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| {
            let images = images.unwrap_or_default();
            validate_model_images(client, &images)?;
            client.steer_with_images(text, &images)
        },
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

#[tauri::command]
pub async fn follow_up(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    text: String,
    images: Option<Vec<ImageContent>>,
) -> Result<Value, String> {
    let outcome = run_mut(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| {
            let images = images.unwrap_or_default();
            validate_model_images(client, &images)?;
            client.follow_up_with_images(text, &images)
        },
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

/// The text recovered by `clear_queue`, plus any later abort failure.
///
/// Clearing and aborting intentionally stay on the unlocked control path: a
/// long compaction holds the mutation lock and must remain interruptible.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StopOutcome {
    pub steering: Vec<String>,
    pub follow_up: Vec<String>,
    pub abort_error: Option<String>,
}

/// Recover queued text before stopping so queued work cannot run after abort.
pub fn stop_with_queue(client: &pi_rpc::PiClient) -> pi_rpc::Result<StopOutcome> {
    let cleared = client
        .clear_queue()
        .map_err(|error| pi_rpc::Error::Protocol(format!("无法取回排队消息，尚未停止：{error}")))?;
    let text = |key: &str| {
        cleared
            .get(key)
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    };
    let outcome = StopOutcome {
        steering: text("steering"),
        follow_up: text("followUp"),
        abort_error: client
            .abort()
            .err()
            .map(|error| format!("排队文字已取回，但停止失败：{error}")),
    };
    Ok(outcome)
}

#[tauri::command]
pub async fn abort(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    let outcome = run(
        Arc::clone(state.inner()),
        session_id.clone(),
        stop_with_queue,
    )
    .await;
    let abort_error = outcome
        .as_ref()
        .ok()
        .and_then(|value| value.get("abortError"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Some(error) = abort_error {
        record(&app, &state, &session_id, &Err(error));
    } else {
        record(&app, &state, &session_id, &outcome);
    }
    outcome
}

#[tauri::command]
pub async fn set_model(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    provider: String,
    model_id: String,
) -> Result<Value, String> {
    let outcome = run_mut(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| client.set_model(&provider, &model_id),
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

#[tauri::command]
pub async fn set_thinking(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    level: String,
) -> Result<Value, String> {
    let outcome = run_mut(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| client.set_thinking_level(&level),
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

#[tauri::command]
pub async fn compact(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    let outcome = run_mut(Arc::clone(state.inner()), session_id.clone(), |client| {
        client.compact()
    })
    .await;
    record(&app, &state, &session_id, &outcome);
    outcome
}

#[tauri::command]
pub async fn new_session(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<SessionSnapshot, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.replace(&session_id, Path::new(""), true))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn switch_session(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    session_path: String,
) -> Result<SessionSnapshot, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        state.replace(&session_id, Path::new(&session_path), false)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_session_name(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    name: String,
) -> Result<Value, String> {
    let label = name.clone();
    let outcome = run(
        Arc::clone(state.inner()),
        session_id.clone(),
        move |client| client.set_session_name(&name),
    )
    .await;
    record(&app, &state, &session_id, &outcome);
    if outcome.is_ok() {
        state.set_label(&session_id, label);
    }
    outcome
}

#[tauri::command]
pub async fn export_html(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    output_path: Option<String>,
) -> Result<Value, String> {
    let path = output_path.map(PathBuf::from);
    run(Arc::clone(state.inner()), session_id, move |client| {
        client.export_html(path.as_deref())
    })
    .await
}

/// Fork/clone preserves the original tab and returns an independently owned branch.
#[tauri::command]
pub async fn fork_session(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    entry_id: String,
) -> Result<BranchResult, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        state.branch(Some(&app), &session_id, Some(&entry_id))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clone_session(
    app: tauri::AppHandle,
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<BranchResult, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.branch(Some(&app), &session_id, None))
        .await
        .map_err(|e| e.to_string())?
}

/// Entries after a cursor, for incremental history loading.
#[tauri::command]
pub async fn get_entries(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    since: Option<String>,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, move |client| {
        client.get_entries(since.as_deref())
    })
    .await
}

/// User messages that can be forked from.
#[tauri::command]
pub async fn get_fork_messages(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.request(serde_json::json!({"type": "get_fork_messages"}))
    })
    .await
}

/// pi's slash commands: extensions, prompt templates and skills.
#[tauri::command]
pub async fn get_slash_commands(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        client.get_commands()
    })
    .await
}

/// Move the open session back to an earlier entry without opening a new tab.
#[tauri::command]
pub async fn navigate_session(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    entry_id: String,
) -> Result<SessionSnapshot, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || state.navigate(&session_id, &entry_id))
        .await
        .map_err(|error| error.to_string())?
}

/// Search user and assistant text in every known session file.
#[tauri::command]
pub async fn search_sessions(
    request: crate::search::SearchRequest,
) -> Result<Vec<crate::search::SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::search::search(&request))
        .await
        .map_err(|error| error.to_string())?
}

/// Delete a session file, preferring the recycle bin when a trash CLI exists.
#[tauri::command]
pub fn delete_session(
    state: State<'_, Arc<SessionState>>,
    session_path: String,
) -> Result<(), String> {
    let path = PathBuf::from(&session_path);
    if state.has_writer(&path) {
        return Err("该会话的进程仍在运行，请先关闭会话后再删除".into());
    }
    if !path.is_file() {
        return Err(format!("no such session file: {session_path}"));
    }
    // `trash` is what pi itself uses in /resume; fall back to a plain delete.
    if let Some(trash) = pi_rpc::discover::which(&["trash.exe", "trash"]) {
        let status = std::process::Command::new(&trash)
            .arg(&path)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            return Ok(());
        }
    }
    std::fs::remove_file(&path).map_err(|error| error.to_string())
}

/// Read the app's own settings.
#[tauri::command]
pub fn get_settings() -> crate::settings::Settings {
    crate::settings::load()
}

/// Write the app's own settings.
#[tauri::command]
pub fn save_settings(
    app: tauri::AppHandle,
    update_state: State<'_, Arc<crate::pi_updates::PiUpdateState>>,
    settings: crate::settings::Settings,
) -> Result<(), String> {
    let was_enabled = update_state.get().enabled;
    crate::settings::save(&settings)?;
    update_state.set_enabled(settings.auto_update_pi);
    crate::pi_updates::emit_status(&app, &update_state);
    if settings.auto_update_pi && !was_enabled {
        tauri::async_runtime::spawn(crate::pi_updates::run(
            app,
            Arc::clone(update_state.inner()),
            false,
        ));
    }
    Ok(())
}

/// Diagnostic channel: append a line to a bounded log file.
///
/// Used to see frontend startup errors in a release build, where the webview
/// console is not reachable. The file rolls over once at 1 MiB so a long-lived
/// install never grows it without bound; one previous generation is kept.
#[tauri::command]
pub fn debug_log(message: String) {
    let Some(mut path) = crate::settings::settings_path() else {
        return;
    };
    path.set_file_name("debug.log");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > 1024 * 1024) {
        let mut previous = path.clone();
        previous.set_file_name("debug.log.1");
        let _ = std::fs::rename(&path, &previous);
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default();
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut file| {
            use std::io::Write;
            writeln!(file, "[{stamp}] {message}")
        });
}

/// Where the app keeps its settings, for the settings page's hint.
#[tauri::command]
pub fn settings_location() -> Option<String> {
    crate::settings::settings_path().map(|path| path.to_string_lossy().to_string())
}

// ---------- M3: code workbench ----------

/// Git status for a project directory.
#[tauri::command]
pub async fn git_status(project_dir: String) -> Result<crate::git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::status(Path::new(&project_dir)))
        .await
        .map_err(|e| e.to_string())
}

/// Diff for one file, or for the whole project when `path` is `None`.
#[tauri::command]
pub async fn git_diff(
    project_dir: String,
    path: Option<String>,
    staged: Option<bool>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::diff(
            Path::new(&project_dir),
            path.as_deref(),
            staged.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stage files into the index. Untracked entries are included (`git add -A`).
#[tauri::command]
pub async fn git_stage(project_dir: String, paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::stage(Path::new(&project_dir), &paths))
        .await
        .map_err(|e| e.to_string())?
}

/// Unstage files back into the worktree.
#[tauri::command]
pub async fn git_unstage(project_dir: String, paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::unstage(Path::new(&project_dir), &paths)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Commit the staged index with a non-empty message.
#[tauri::command]
pub async fn git_commit(project_dir: String, message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::commit(Path::new(&project_dir), &message)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Apply one unified-diff hunk to the index, or reverse it to unstage.
#[tauri::command]
pub async fn git_apply_patch(
    project_dir: String,
    patch: String,
    reverse: Option<bool>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::apply_patch(Path::new(&project_dir), &patch, reverse.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_branches(project_dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::list_branches(Path::new(&project_dir)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_checkout(project_dir: String, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::checkout_branch(Path::new(&project_dir), &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_create_branch(project_dir: String, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::create_branch(Path::new(&project_dir), &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pty_open(
    app: tauri::AppHandle,
    terminals: State<'_, Arc<crate::pty::TerminalState>>,
    cwd: String,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<crate::pty::TerminalInfo, String> {
    let terminals = Arc::clone(terminals.inner());
    tauri::async_runtime::spawn_blocking(move || {
        terminals.open(app, Path::new(&cwd), cols.unwrap_or(80), rows.unwrap_or(24))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn pty_write(
    terminals: State<'_, Arc<crate::pty::TerminalState>>,
    id: String,
    data: String,
) -> Result<(), String> {
    terminals.write(&id, &data)
}

#[tauri::command]
pub fn pty_resize(
    terminals: State<'_, Arc<crate::pty::TerminalState>>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    terminals.resize(&id, cols, rows)
}

#[tauri::command]
pub fn pty_close(
    terminals: State<'_, Arc<crate::pty::TerminalState>>,
    id: String,
) -> Result<(), String> {
    terminals.close(&id)
}

/// List a project's files. `depth` 1 means one level; larger walks deeper.
#[tauri::command]
pub async fn list_files(
    project_dir: String,
    relative: Option<String>,
    depth: Option<usize>,
) -> Result<Vec<crate::files::FileNode>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::files::list_dir(
            Path::new(&project_dir),
            relative.as_deref(),
            depth.unwrap_or(2).clamp(1, 6),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Read a text file for the preview pane.
#[tauri::command]
pub async fn read_text_file(
    path: String,
    max_bytes: Option<usize>,
) -> Result<crate::files::TextFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::files::read_text(Path::new(&path), max_bytes.unwrap_or(512 * 1024))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Language hint for a path, so the preview can label the code block.
#[tauri::command]
pub fn file_language(path: String) -> String {
    crate::files::language_of(Path::new(&path)).to_string()
}

/// Save an edited preview file back to disk, refusing to overwrite external
/// changes when `if_matches` no longer matches what is on disk.
#[tauri::command]
pub async fn write_text_file(
    path: String,
    content: String,
    if_matches: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::files::write_text(Path::new(&path), &content, if_matches.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// One of pi's configuration files (models/auth/settings), read-only and with
/// key-like values masked, for the settings page's config cards. The project
/// decides which agent directory is read, the same way sessions are launched.
#[tauri::command]
pub async fn read_pi_config(
    kind: String,
    project_dir: Option<String>,
) -> Result<crate::pi_config::PiConfigFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::pi_config::read_for_project(&kind, project_dir.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// pi's recent stderr output, for the log panel.
#[tauri::command]
pub async fn session_logs(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
) -> Result<Value, String> {
    run(Arc::clone(state.inner()), session_id, |client| {
        Ok(client.stderr_tail())
    })
    .await
    .map(|logs| serde_json::json!({ "lines": logs }))
}

#[tauri::command]
pub async fn answer_ui(
    state: State<'_, Arc<SessionState>>,
    session_id: String,
    reply: UiReplyRequest,
) -> Result<(), String> {
    let (request_id, reply_value) = reply.into_reply();
    run(Arc::clone(state.inner()), session_id, move |client| {
        client.respond_ui(&request_id, &reply_value).map(|_| ())
    })
    .await
    .map(|_| ())
}

fn validate_model_images(client: &pi_rpc::PiClient, images: &[ImageContent]) -> pi_rpc::Result<()> {
    pi_rpc::validate_images(images)?;
    if !images.is_empty() {
        let state = client.get_state()?;
        if !state["model"]["input"]
            .as_array()
            .is_some_and(|input| input.iter().any(|kind| kind.as_str() == Some("image")))
        {
            return Err(pi_rpc::Error::Protocol(
                "当前模型不支持图片，请切换支持图片的模型".into(),
            ));
        }
    }
    Ok(())
}

async fn run_mut<T>(
    state: Arc<SessionState>,
    session_id: String,
    f: impl FnOnce(&pi_rpc::PiClient) -> pi_rpc::Result<T> + Send + 'static,
) -> Result<Value, String>
where
    T: serde::Serialize,
{
    tauri::async_runtime::spawn_blocking(move || {
        state
            .with_mutation(&session_id, f)
            .and_then(|value| serde_json::to_value(value).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Run one blocking pi call off the async runtime.
async fn run<T>(
    state: std::sync::Arc<SessionState>,
    session_id: String,
    f: impl FnOnce(&pi_rpc::PiClient) -> pi_rpc::Result<T> + Send + 'static,
) -> Result<Value, String>
where
    T: serde::Serialize,
{
    tauri::async_runtime::spawn_blocking(move || {
        state
            .with(&session_id, f)
            .and_then(|value| serde_json::to_value(value).map_err(|error| error.to_string()))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Keep the last error on the session so the tab can surface it.
fn record(
    app: &tauri::AppHandle,
    state: &SessionState,
    session_id: &str,
    outcome: &Result<Value, String>,
) {
    if let Err(error) = outcome {
        state.record_error(session_id, error.clone());
        let _ = app.emit(
            "pi://toast",
            serde_json::json!({ "sessionId": session_id, "message": error }),
        );
    }
}
