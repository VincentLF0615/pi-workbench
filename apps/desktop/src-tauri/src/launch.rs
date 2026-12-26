//! How a project directory becomes the pi process we spawn.

use std::path::{Path, PathBuf};

use crate::settings::PiSetup;

/// Remembered on the session so a restart uses the same pi, not a later edit.
#[derive(Debug, Clone, Default)]
pub struct LaunchExtras {
    pub executable: Option<PathBuf>,
    pub extra_args: Vec<String>,
    pub env: Vec<(String, String)>,
}

pub fn for_project(project: &Path, executable: Option<PathBuf>) -> LaunchExtras {
    let settings = crate::settings::load();
    let mut extras = extras_for(matching_setup(&settings.pi_setups, project));
    if executable.is_some() {
        extras.executable = executable;
    }
    // Resolve the same installation PiClient::spawn will use, so the bridge
    // is only passed to a pi that can actually load it.
    let spec = pi_rpc::discover::discover(extras.executable.as_deref()).ok();
    extras
        .extra_args
        .extend(crate::bridge::extension_args(spec.as_ref()));
    extras
}

pub fn matching_setup<'a>(setups: &'a [PiSetup], project: &Path) -> Option<&'a PiSetup> {
    let key = project_key(project);
    setups.iter().find(|setup| {
        setup.projects.iter().any(|candidate| {
            !candidate.trim().is_empty() && project_key(Path::new(candidate.trim())) == key
        })
    })
}

pub fn extras_for(setup: Option<&PiSetup>) -> LaunchExtras {
    let Some(setup) = setup else {
        return LaunchExtras::default();
    };
    LaunchExtras {
        executable: non_empty(&setup.executable).map(PathBuf::from),
        extra_args: setup
            .args
            .iter()
            .map(|arg| arg.trim().to_string())
            .filter(|arg| !arg.is_empty() && !arg.chars().any(|c| c.is_control()))
            .collect(),
        env: env_for(setup),
    }
}

pub fn env_for(setup: &PiSetup) -> Vec<(String, String)> {
    let mut env = Vec::new();
    if let Some(dir) = non_empty(&setup.agent_dir) {
        env.push(("PI_CODING_AGENT_DIR".into(), dir.to_string()));
    }
    for pair in &setup.env {
        let key = pair.key.trim();
        if !valid_env_key(key) || key.eq_ignore_ascii_case("PI_CODING_AGENT_DIR") {
            continue;
        }
        env.push((key.to_string(), pair.value.clone()));
    }
    env
}

fn non_empty(value: &str) -> Option<&str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn valid_env_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 128
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !key.chars().next().is_some_and(|c| c.is_ascii_digit())
}

pub fn project_key(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    let text = text.trim().trim_end_matches('\\');
    #[cfg(windows)]
    {
        text.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        text.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::SetupEnv;

    fn setup(agent: &str, projects: &[&str]) -> PiSetup {
        PiSetup {
            name: "lab".into(),
            agent_dir: agent.into(),
            executable: " D:\\pi\\pi.exe ".into(),
            args: vec![" --no-skills ".into(), "\n".into()],
            env: vec![
                SetupEnv {
                    key: "OPENAI_BASE_URL".into(),
                    value: "http://127.0.0.1:9".into(),
                },
                SetupEnv {
                    key: "PI_CODING_AGENT_DIR".into(),
                    value: "should-not-override".into(),
                },
                SetupEnv {
                    key: "1BAD".into(),
                    value: "no".into(),
                },
            ],
            projects: projects.iter().map(|p| (*p).to_string()).collect(),
        }
    }

    #[test]
    fn project_match_is_case_insensitive_and_builds_a_safe_environment() {
        let setups = vec![setup("E:\\agents\\lab", &["e:/Work/Demo"])];
        let found = matching_setup(&setups, Path::new("E:\\work\\demo\\")).unwrap();
        let extras = extras_for(Some(found));
        assert_eq!(extras.executable.unwrap(), PathBuf::from("D:\\pi\\pi.exe"));
        assert_eq!(extras.extra_args, vec!["--no-skills".to_string()]);
        assert_eq!(
            extras.env,
            vec![
                ("PI_CODING_AGENT_DIR".into(), "E:\\agents\\lab".into()),
                ("OPENAI_BASE_URL".into(), "http://127.0.0.1:9".into()),
            ]
        );
        assert!(matching_setup(&setups, Path::new("E:\\work\\other")).is_none());
    }
}
