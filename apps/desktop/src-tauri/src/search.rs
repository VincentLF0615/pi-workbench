//! Search user and assistant text across session files. Tool output is skipped.

use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;

use regex::RegexBuilder;
use serde::{Deserialize, Serialize};

use crate::sessions;
use crate::settings;

const MAX_HITS: usize = 80;
const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub session_path: String,
    pub session_id: String,
    pub cwd: Option<String>,
    pub entry_id: String,
    pub role: String,
    pub excerpt: String,
    pub title: String,
}

pub fn search(request: &SearchRequest) -> Result<Vec<SearchHit>, String> {
    let query = request.query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("搜索词太长".into());
    }
    let pattern = if request.regex {
        Some(
            RegexBuilder::new(query)
                .case_insensitive(!request.case_sensitive)
                .size_limit(1 << 20)
                .build()
                .map_err(|error| format!("正则无效：{error}"))?,
        )
    } else {
        None
    };

    let mut hits = Vec::new();
    for root in sessions::session_roots(&settings::load().pi_setups) {
        if hits.len() >= MAX_HITS {
            break;
        }
        scan_root(&root, request, pattern.as_ref(), &mut hits);
    }
    Ok(hits)
}

fn scan_root(
    root: &Path,
    request: &SearchRequest,
    pattern: Option<&regex::Regex>,
    hits: &mut Vec<SearchHit>,
) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        if hits.len() >= MAX_HITS {
            return;
        }
        let path = entry.path();
        if path.is_dir() {
            scan_root(&path, request, pattern, hits);
            continue;
        }
        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
            continue;
        }
        if entry
            .metadata()
            .ok()
            .is_some_and(|meta| meta.len() > MAX_FILE_BYTES)
        {
            continue;
        }
        scan_file(&path, request, pattern, hits);
    }
}

fn scan_file(
    path: &Path,
    request: &SearchRequest,
    pattern: Option<&regex::Regex>,
    hits: &mut Vec<SearchHit>,
) {
    let Ok(file) = File::open(path) else { return };
    let mut session_id = String::new();
    let mut cwd = None;
    let mut title = String::new();
    let mut pending = Vec::new();
    for line in BufReader::new(file).lines() {
        if hits.len() + pending.len() >= MAX_HITS {
            break;
        }
        let Ok(line) = line else { continue };
        if line.len() > 64 * 1024 {
            continue;
        }
        let Ok(record) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        match record.get("type").and_then(|value| value.as_str()) {
            Some("session") => {
                if session_id.is_empty() {
                    session_id = record
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                }
                if cwd.is_none() {
                    cwd = record
                        .get("cwd")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned);
                }
            }
            Some("message") => {
                let role = record
                    .pointer("/message/role")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if role != "user" && role != "assistant" {
                    continue;
                }
                let text = sessions::message_text(
                    record.get("message").unwrap_or(&serde_json::Value::Null),
                );
                if title.is_empty() && role == "user" {
                    title = sessions::truncate(&text, 80);
                }
                let Some((start, end)) = locate(&text, request, pattern) else {
                    continue;
                };
                let entry_id = record
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if entry_id.is_empty() {
                    continue;
                }
                pending.push(SearchHit {
                    session_path: path.to_string_lossy().into_owned(),
                    session_id: session_id.clone(),
                    cwd: cwd.clone(),
                    entry_id,
                    role: role.to_string(),
                    excerpt: excerpt(&text, start, end),
                    title: String::new(),
                });
            }
            _ => {}
        }
    }
    if title.is_empty() {
        title = path
            .file_stem()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "会话".into());
    }
    for mut hit in pending {
        hit.title = title.clone();
        hits.push(hit);
    }
}

fn locate(
    text: &str,
    request: &SearchRequest,
    pattern: Option<&regex::Regex>,
) -> Option<(usize, usize)> {
    if let Some(pattern) = pattern {
        let matched = pattern.find(text)?;
        let start = text[..matched.start()].chars().count();
        let end = start + matched.as_str().chars().count();
        return whole_word(text, start, end, request.whole_word);
    }
    let (hay, needle) = if request.case_sensitive {
        (text.to_string(), request.query.trim().to_string())
    } else {
        (text.to_lowercase(), request.query.trim().to_lowercase())
    };
    if needle.is_empty() {
        return None;
    }
    let byte = hay.find(&needle)?;
    let start = hay[..byte].chars().count();
    let end = start + needle.chars().count();
    whole_word(&hay, start, end, request.whole_word)
}

fn whole_word(text: &str, start: usize, end: usize, required: bool) -> Option<(usize, usize)> {
    if !required {
        return Some((start, end));
    }
    let chars: Vec<char> = text.chars().collect();
    let before = start == 0 || !is_word(chars[start - 1]);
    let after = end >= chars.len() || !is_word(chars[end]);
    if before && after {
        Some((start, end))
    } else {
        None
    }
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn excerpt(text: &str, start: usize, end: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    let from = start.saturating_sub(36);
    let to = (end + 72).min(chars.len());
    let mut out: String = chars[from..to].iter().collect();
    out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if from > 0 {
        out.insert(0, '…');
    }
    if to < chars.len() {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn file(dir: &Path, name: &str, body: &str) -> std::path::PathBuf {
        let path = dir.join(name);
        let mut out = File::create(&path).unwrap();
        write!(out, "{body}").unwrap();
        path
    }

    #[test]
    fn searches_user_and_assistant_text_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(
            dir.path(),
            "one.jsonl",
            concat!(
                "{\"type\":\"session\",\"id\":\"s1\",\"cwd\":\"E:/work\"}\n",
                "{\"type\":\"message\",\"id\":\"u1\",\"message\":{\"role\":\"user\",\"content\":\"find the Widget\"}}\n",
                "{\"type\":\"message\",\"id\":\"t1\",\"message\":{\"role\":\"toolResult\",\"content\":[{\"type\":\"text\",\"text\":\"Widget in a tool\"}]}}\n",
                "{\"type\":\"message\",\"id\":\"a1\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"no widgets here\"}]}}\n",
            ),
        );
        let request = SearchRequest {
            query: "widget".into(),
            case_sensitive: false,
            whole_word: true,
            regex: false,
        };
        let mut hits = Vec::new();
        scan_file(&path, &request, None, &mut hits);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].entry_id, "u1");
        assert_eq!(hits[0].role, "user");
        assert_eq!(hits[0].cwd.as_deref(), Some("E:/work"));
        assert_eq!(hits[0].title, "find the Widget");

        let mut sensitive = request;
        sensitive.case_sensitive = true;
        sensitive.query = "widget".into();
        let mut hits = Vec::new();
        scan_file(&path, &sensitive, None, &mut hits);
        assert!(hits.is_empty());
    }

    #[test]
    fn regex_can_miss_a_partial_word_when_whole_word_is_on() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(
            dir.path(),
            "two.jsonl",
            "{\"type\":\"message\",\"id\":\"a1\",\"message\":{\"role\":\"assistant\",\"content\":\"rewidgeted\"}}\n",
        );
        let request = SearchRequest {
            query: "widget".into(),
            case_sensitive: false,
            whole_word: true,
            regex: true,
        };
        let pattern = RegexBuilder::new("widget")
            .case_insensitive(true)
            .build()
            .unwrap();
        let mut hits = Vec::new();
        scan_file(&path, &request, Some(&pattern), &mut hits);
        assert!(hits.is_empty());
    }
}
