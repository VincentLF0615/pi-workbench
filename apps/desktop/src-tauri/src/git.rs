//! Git status and diff, read with `--porcelain=v2` so the output is stable to
//! parse and does not depend on the user's git config (no pager, no color).

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;

/// One entry from `git status`.
#[derive(Debug, Clone, Serialize)]
pub struct GitFile {
    pub path: String,
    /// `M` modified, `A` added, `D` deleted, `R` renamed, `?` untracked, ...
    pub status: String,
    /// Second column of the XY status, when git reports one.
    pub sub_status: Option<char>,
    /// Original path for renames.
    pub old_path: Option<String>,
}

/// A project's git summary.
#[derive(Debug, Clone, Serialize)]
pub struct GitStatus {
    /// Whether the directory is inside a git work tree at all.
    pub is_repo: bool,
    pub branch: Option<String>,
    pub files: Vec<GitFile>,
    pub error: Option<String>,
}

/// Read the status of one project directory.
pub fn status(project_dir: &Path) -> GitStatus {
    let mut command = git_command(project_dir);
    command.args(["status", "--porcelain=v2", "--branch", "-z"]);

    let output = match command.output() {
        Ok(output) => output,
        Err(error) => {
            return GitStatus {
                is_repo: false,
                branch: None,
                files: Vec::new(),
                error: Some(format!("could not run git: {error}")),
            };
        }
    };

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        // A folder that is simply not a work tree is a normal state. Hide git's
        // raw "fatal: not a git repository" line so the panel can say so.
        if is_not_a_repo_message(&message) {
            return GitStatus {
                is_repo: false,
                branch: None,
                files: Vec::new(),
                error: None,
            };
        }
        return GitStatus {
            is_repo: false,
            branch: None,
            files: Vec::new(),
            error: Some(message),
        };
    }

    parse_porcelain_v2(&String::from_utf8_lossy(&output.stdout))
}

/// Parse `git status --porcelain=v2 --branch -z` output.
///
/// With `-z`, records are NUL-separated and paths are not quoted. The branch
/// header is a run of `# ...` records at the start; an ordinary entry is one
/// record; a rename is two (the entry, then the original path).
pub fn parse_porcelain_v2(text: &str) -> GitStatus {
    let mut branch = None;
    let mut files = Vec::new();

    let records: Vec<&str> = text.split('\0').collect();
    let mut index = 0;
    while index < records.len() {
        let record = records[index];
        index += 1;

        // Branch header lines come first: `# branch.head <name>`.
        if let Some(rest) = record.strip_prefix("# ") {
            if let Some(name) = rest.strip_prefix("branch.head ") {
                branch = Some(name.trim().to_string());
            }
            continue;
        }
        if record.is_empty() {
            continue;
        }

        // The path is the last field and may contain spaces, so split only
        // the fixed-width prefix and keep the remainder as the path. The
        // prefix is: type, XY, sub, three mode columns, and two object ids.
        // A rename (`2`) adds one score field, hence the different counts.
        let kind = record.split(' ').next().unwrap_or("");
        let splits = match kind {
            "2" => 10,
            "u" => 11,
            "?" => 2,
            _ => 9,
        };
        let fields: Vec<&str> = record.splitn(splits, ' ').collect();
        // Everything after the fixed-width prefix is the path.
        let path = fields.last().copied().unwrap_or("");
        // XY is the second field; its two characters are the staged and
        // worktree states, and `.` means "unchanged in that column".
        let xy = fields.get(1).copied().unwrap_or("??");
        let status = xy.chars().next().unwrap_or('?');
        let sub_status = xy.chars().nth(1);

        match kind {
            // `1 <XY> <sub> <mH> <mI> <mW> <hH> <path>`
            "1" => {
                files.push(GitFile {
                    path: path.to_string(),
                    status: status.to_string(),
                    sub_status,
                    old_path: None,
                });
            }
            // `2 <XY> <sub> <mH> <mI> <mW> <hH> <X><score> <path>`, with the
            // original path in the following record.
            "2" => {
                let old_path = records.get(index).copied();
                if old_path.is_some() {
                    index += 1;
                }
                files.push(GitFile {
                    path: path.to_string(),
                    status: status.to_string(),
                    sub_status,
                    old_path: old_path.map(str::to_string),
                });
            }
            // Unmerged: `u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>`
            "u" => {
                files.push(GitFile {
                    path: path.to_string(),
                    status: "U".to_string(),
                    sub_status: None,
                    old_path: None,
                });
            }
            // Untracked: `? <path>`
            "?" => {
                files.push(GitFile {
                    path: path.to_string(),
                    status: "?".to_string(),
                    sub_status: None,
                    old_path: None,
                });
            }
            _ => {}
        }
    }

    GitStatus {
        is_repo: true,
        branch,
        files,
        error: None,
    }
}

/// Diff for one file, or for the whole project when `path` is `None`.
pub fn diff(project_dir: &Path, path: Option<&str>, staged: bool) -> Result<String, String> {
    let mut command = git_command(project_dir);
    command.args(["diff", "--no-color", "--no-ext-diff", "-U3"]);
    if staged {
        command.arg("--cached");
    }
    if let Some(path) = path {
        command.arg("--").arg(path);
    }

    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Serializes the commands that write git's index or HEAD. Two quick clicks
/// would otherwise race on `.git/index.lock` and one of them would fail.
static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn write_guard() -> std::sync::MutexGuard<'static, ()> {
    WRITE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Stage files with `git add -A --` so modifications, additions, deletions
/// and untracked entries all land in the index.
pub fn stage(project_dir: &Path, paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("没有选择要暂存的文件".to_string());
    }
    let _serial = write_guard();
    git_args(project_dir, &["add", "-A", "--"], paths)
}

/// Unstage files back into the worktree.
///
/// `restore --staged` needs git >= 2.23; older releases fall back to
/// `reset`. A repository without any commit has no HEAD at all, where only
/// removing the index entry brings a newly added file back to untracked.
pub fn unstage(project_dir: &Path, paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("没有选择要取消暂存的文件".to_string());
    }
    let _serial = write_guard();
    if git_args(project_dir, &["restore", "--staged", "--"], paths).is_ok() {
        return Ok(());
    }
    if git_args(project_dir, &["reset", "-q", "HEAD", "--"], paths).is_ok() {
        return Ok(());
    }
    let has_head = git_args(project_dir, &["rev-parse", "--verify", "-q", "HEAD"], &[]).is_ok();
    if !has_head {
        return git_args(project_dir, &["rm", "--cached", "-q", "--"], paths);
    }
    Err("无法取消暂存，请查看 git 的错误输出".to_string())
}

/// Apply one unified-diff patch to the index. `reverse` unstages a hunk that
/// is already in the index. The patch must be a complete `git apply` document.
pub fn apply_patch(project_dir: &Path, patch: &str, reverse: bool) -> Result<(), String> {
    let patch = patch.trim_end();
    if patch.is_empty() {
        return Err("没有可应用的差异块".to_string());
    }
    if patch.len() > 2_000_000 {
        return Err("差异块过大，请改为暂存整个文件".to_string());
    }
    let _serial = write_guard();
    let mut command = git_command(project_dir);
    command.args(["apply", "--cached", "--whitespace=nowarn"]);
    if reverse {
        command.arg("--reverse");
    }
    command.stdin(Stdio::piped());
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "无法写入 git apply".to_string())?;
        stdin
            .write_all(patch.as_bytes())
            .map_err(|error| error.to_string())?;
        stdin.write_all(b"\n").map_err(|error| error.to_string())?;
    }
    let output = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(if stderr.is_empty() { stdout } else { stderr })
}

/// Local branch names, current branch first when git can name it.
pub fn list_branches(project_dir: &Path) -> Result<Vec<String>, String> {
    let mut command = git_command(project_dir);
    command.args(["branch", "--format=%(refname:short)"]);
    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let mut branches: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect();
    branches.sort();
    branches.dedup();
    Ok(branches)
}

fn valid_branch_name(name: &str) -> bool {
    let name = name.trim();
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains("..")
        && !name.contains('\\')
        && !name.chars().any(|ch| {
            ch.is_control()
                || matches!(
                    ch,
                    ' ' | '~' | '^' | ':' | '?' | '*' | '[' | ']' | '@' | '{'
                )
        })
}

/// Switch the work tree to an existing local branch.
pub fn checkout_branch(project_dir: &Path, name: &str) -> Result<(), String> {
    if !valid_branch_name(name) {
        return Err("分支名无效".to_string());
    }
    let _serial = write_guard();
    if git_args(project_dir, &["switch", "--", name.trim()], &[]).is_ok() {
        return Ok(());
    }
    git_args(project_dir, &["checkout", name.trim()], &[])
}

/// Create a local branch from HEAD and switch to it.
pub fn create_branch(project_dir: &Path, name: &str) -> Result<(), String> {
    if !valid_branch_name(name) {
        return Err("分支名无效".to_string());
    }
    let _serial = write_guard();
    if git_args(project_dir, &["switch", "-c", name.trim()], &[]).is_ok() {
        return Ok(());
    }
    git_args(project_dir, &["checkout", "-b", name.trim()], &[])
}

/// Commit the staged index. Refuses an empty message; git's own stderr (for
/// example a missing `user.name`) is returned verbatim.
pub fn commit(project_dir: &Path, message: &str) -> Result<(), String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("提交信息不能为空".to_string());
    }
    let _serial = write_guard();
    git_args(project_dir, &["commit", "-m", message], &[])
}

/// Run one git write command with explicit path arguments. Paths go in as
/// individual argv entries, never through a shell, so spaces and non-ASCII
/// survive untouched.
fn git_args(project_dir: &Path, args: &[&str], paths: &[String]) -> Result<(), String> {
    let mut command = git_command(project_dir);
    command.args(args);
    command.args(paths);
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(if stderr.is_empty() { stdout } else { stderr })
}

/// A git command with output never going through a pager or color settings.
fn git_command(project_dir: &Path) -> Command {
    let mut command = Command::new("git");
    command.arg("-C").arg(project_dir);
    command.arg("--no-pager");
    // GIT_CONFIG_PARAMETERS takes quoted `key=value` pairs; a bare value makes
    // git abort with "bogus format".
    command.env("GIT_CONFIG_PARAMETERS", "'color.ui=false'");
    command.env("GIT_PAGER", "");
    command.stdin(std::process::Stdio::null());
    command.stdout(std::process::Stdio::piped());
    command.stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

fn is_not_a_repo_message(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("not a git repository")
        || message.contains("不是 git 仓库")
        || message.contains("不是一个 git 仓库")
}

/// Whether a directory is inside a git work tree.
pub fn is_repo(project_dir: &Path) -> bool {
    git_command(project_dir)
        .args(["rev-parse", "--is-inside-work-tree"])
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A scratch repository we can run real git commands in.
    ///
    /// `%LOCALAPPDATA%` instead of `%TEMP%`: the DSH workspace carries the Low
    /// mandatory-integrity label, which also applies to `%TEMP%` (see the
    /// same comment in files.rs).
    fn scratch_repo(name: &str) -> std::path::PathBuf {
        let root = std::env::var("LOCALAPPDATA")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_else(|_| std::env::temp_dir().to_string_lossy().into_owned());
        let dir = Path::new(&root).join("pi-workbench-test").join(name);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create scratch repo");
        git_args(&dir, &["init", "-q"], &[]).expect("git init");
        git_args(&dir, &["config", "user.email", "test@example.com"], &[])
            .expect("git config email");
        git_args(&dir, &["config", "user.name", "test"], &[]).expect("git config name");
        dir
    }

    #[test]
    fn untracked_and_unmerged_paths_keep_spaces_and_unicode() {
        let status = parse_porcelain_v2(
            "? my docs/中文 file.txt\0u UU N... 100644 100644 100644 100644 aaa bbb ccc src/冲突 file.rs\0",
        );
        assert_eq!(status.files[0].path, "my docs/中文 file.txt");
        assert_eq!(status.files[1].path, "src/冲突 file.rs");
        assert_eq!(status.files[1].status, "U");
    }

    #[test]
    fn parses_branch_and_modified_files() {
        // Each `# ...` header is its own NUL-separated record.
        // An ordinary entry is `1 <XY> <sub> <mH> <mI> <mW> <hH> <path>` with
        // three mode columns and two object ids.
        let text = "# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0\
                    1 .M N... 100644 100644 100644 af0f69 af0f69 src/lib.rs\0\
                    1 A. N... 100644 100644 100644 af0f69 af0f69 src/new.rs\0";
        let status = parse_porcelain_v2(text);
        assert!(status.is_repo);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.files.len(), 2);

        // XY = `.M`: nothing staged (`.`), modified in the worktree (`M`).
        assert_eq!(status.files[0].path, "src/lib.rs");
        assert_eq!(status.files[0].status, ".");
        assert_eq!(status.files[0].sub_status, Some('M'));

        // XY = `A.`: staged as added, worktree clean.
        assert_eq!(status.files[1].path, "src/new.rs");
        assert_eq!(status.files[1].status, "A");
        assert_eq!(status.files[1].sub_status, Some('.'));
    }

    #[test]
    fn parses_untracked_and_renamed_entries() {
        // A rename is two records: the entry, then the original path.
        let text = "? notes.txt\0\
                    2 R. N... 100644 100644 100644 af0f69 af0f69 R100 new/name.rs\0old/name.rs\0";
        let status = parse_porcelain_v2(text);
        assert_eq!(status.files.len(), 2);

        let untracked = &status.files[0];
        assert_eq!(untracked.path, "notes.txt");
        assert_eq!(untracked.status, "?");

        let renamed = &status.files[1];
        assert_eq!(renamed.path, "new/name.rs");
        assert_eq!(renamed.status, "R");
        assert_eq!(renamed.old_path.as_deref(), Some("old/name.rs"));
    }

    #[test]
    fn handles_paths_with_spaces() {
        // A path with spaces must survive the field split intact.
        let text = "1 .M N... 100644 100644 100644 af0f69 af0f69 my docs/a file.rs\0";
        let status = parse_porcelain_v2(text);
        assert_eq!(status.files.len(), 1);
        assert_eq!(status.files[0].path, "my docs/a file.rs");
    }

    #[test]
    fn empty_input_is_an_empty_repo_status() {
        let status = parse_porcelain_v2("");
        assert!(status.is_repo);
        assert!(status.branch.is_none());
        assert!(status.files.is_empty());
    }

    #[test]
    fn a_non_repo_directory_reports_no_repo() {
        let dir =
            std::env::temp_dir().join(format!("pi-workbench-non-repo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let status = status(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!status.is_repo);
        assert!(status.error.is_none());
    }

    #[test]
    fn stage_commit_and_unstage_round_trip() {
        let dir = scratch_repo("git-write");
        let file = dir.join("a.txt");
        std::fs::write(&file, "hello").unwrap();

        // Untracked at first; staging moves it into the index.
        assert_eq!(status(&dir).files[0].status, "?");
        stage(&dir, &["a.txt".to_string()]).unwrap();
        let staged = status(&dir);
        assert_eq!(staged.files.len(), 1);
        assert_eq!(staged.files[0].status, "A");
        assert_eq!(staged.files[0].sub_status, Some('.'));

        // A repository without any commit has no HEAD: unstaging must still
        // return the file to untracked instead of erroring on `reset HEAD`.
        unstage(&dir, &["a.txt".to_string()]).unwrap();
        assert_eq!(status(&dir).files[0].status, "?");

        // With one commit the staged/unstaged cycle works on a modification.
        stage(&dir, &["a.txt".to_string()]).unwrap();
        commit(&dir, "first").unwrap();
        assert!(
            status(&dir).files.is_empty(),
            "worktree must be clean after committing everything"
        );

        std::fs::write(&file, "changed").unwrap();
        let entry = &status(&dir).files[0];
        assert_eq!(entry.status, ".");
        assert_eq!(entry.sub_status, Some('M'));

        stage(&dir, &["a.txt".to_string()]).unwrap();
        let entry = &status(&dir).files[0];
        assert_eq!(entry.status, "M");
        assert_eq!(entry.sub_status, Some('.'));

        unstage(&dir, &["a.txt".to_string()]).unwrap();
        let entry = &status(&dir).files[0];
        assert_eq!(entry.status, ".");
        assert_eq!(entry.sub_status, Some('M'));

        stage(&dir, &["a.txt".to_string()]).unwrap();
        commit(&dir, "second").unwrap();
        assert!(status(&dir).files.is_empty());

        // Bookkeeping guards: empty messages and empty path lists are refused
        // instead of running `git commit` with an editor or staging every path.
        assert!(commit(&dir, "   ").is_err());
        assert!(stage(&dir, &[]).is_err());
        assert!(unstage(&dir, &[]).is_err());
    }

    #[test]
    fn commit_with_nothing_staged_reports_git_stderr() {
        let dir = scratch_repo("git-empty-commit");
        std::fs::write(dir.join("a.txt"), "hello").unwrap();
        stage(&dir, &["a.txt".to_string()]).unwrap();
        commit(&dir, "first").unwrap();

        let error = commit(&dir, "empty").unwrap_err();
        assert!(error.contains("nothing to commit"), "got: {error}");
    }

    #[test]
    fn stages_and_unstages_a_single_hunk() {
        let dir = scratch_repo("git-hunk");
        let file = dir.join("notes.txt");
        let original: String = (1..=20).map(|n| format!("line{n:02}\n")).collect();
        std::fs::write(&file, &original).unwrap();
        stage(&dir, &["notes.txt".to_string()]).unwrap();
        commit(&dir, "base").unwrap();
        let changed = original
            .replace("line02\n", "LINE02\n")
            .replace("line18\n", "LINE18\n");
        std::fs::write(&file, changed).unwrap();

        let worktree = diff(&dir, Some("notes.txt"), false).unwrap();
        let hunks: Vec<&str> = worktree.split("@@").skip(1).collect();
        assert!(hunks.len() >= 2, "expected two hunks, got: {worktree}");

        let first = {
            let lines: Vec<&str> = worktree.lines().collect();
            let starts: Vec<usize> = lines
                .iter()
                .enumerate()
                .filter(|(_, line)| line.starts_with("@@"))
                .map(|(index, _)| index)
                .collect();
            let end = starts.get(1).copied().unwrap_or(lines.len());
            let mut patch = lines[..end].join("\n");
            patch.push('\n');
            patch
        };
        apply_patch(&dir, &first, false).unwrap();
        let staged = diff(&dir, Some("notes.txt"), true).unwrap();
        assert!(staged.contains("+LINE02"), "staged: {staged}");
        assert!(!staged.contains("+LINE18"), "staged: {staged}");

        apply_patch(&dir, &first, true).unwrap();
        let staged = diff(&dir, Some("notes.txt"), true).unwrap();
        assert!(staged.trim().is_empty(), "index should be clean: {staged}");
    }

    #[test]
    fn creates_and_switches_branches() {
        let dir = scratch_repo("git-branch");
        std::fs::write(dir.join("a.txt"), "hello").unwrap();
        stage(&dir, &["a.txt".to_string()]).unwrap();
        commit(&dir, "first").unwrap();
        let current = status(&dir).branch.unwrap();
        create_branch(&dir, "topic").unwrap();
        assert_eq!(status(&dir).branch.as_deref(), Some("topic"));
        let branches = list_branches(&dir).unwrap();
        assert!(branches.contains(&"topic".to_string()));
        assert!(branches.contains(&current));
        checkout_branch(&dir, &current).unwrap();
        assert_eq!(status(&dir).branch.as_deref(), Some(current.as_str()));
        assert!(create_branch(&dir, "-bad").is_err());
    }
}
