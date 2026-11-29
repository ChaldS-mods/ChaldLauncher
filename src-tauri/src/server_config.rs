//! Server-folder config editor and presets. Порт `src/shared/serverConfig.ts` +
//! `src/main/serverConfig.ts`. Все пресеты принудительно выставляют online-mode=false.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::errors::{AppError, AppResult};
use crate::paths;

const CONFIG_MAX_BYTES: u64 = 256 * 1024;
const EXTENSIONS: &[&str] = &["properties", "txt", "json", "yml", "yaml", "toml", "conf"];
const EXCLUDED: &[&str] = &["chald-server.json", "chald-sync.json", "eula.txt"];

#[derive(Debug, Clone, Serialize)]
pub struct ConfigFileView {
    pub name: String,
    pub content: String,
}

fn is_editable(name: &str) -> bool {
    let base = name.rsplit('/').next().unwrap_or("");
    if base.is_empty() || base.starts_with('.') || EXCLUDED.contains(&base.to_ascii_lowercase().as_str()) {
        return false;
    }
    let Some((_, ext)) = base.rsplit_once('.') else { return false };
    EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

fn config_path(server: &Path, name: &str) -> AppResult<PathBuf> {
    let cleaned = name.replace('\\', "/").trim_start_matches("./").trim_end_matches('/').to_string();
    if cleaned.is_empty() || cleaned.contains("..") || cleaned.starts_with('/') || !is_editable(&cleaned) {
        return Err(AppError::new("SERVER_CONFIG_FILE", "Недопустимый файл конфигурации"));
    }
    let parts: Vec<&str> = cleaned.split('/').collect();
    paths::resolve_inside(server, &parts)
}

pub fn list_config_files(server: &Path) -> AppResult<Vec<ConfigFileView>> {
    let mut candidates: Vec<String> = Vec::new();
    if let Ok(entries) = fs::read_dir(server) {
        for entry in entries.flatten() {
            if entry.path().is_file() {
                let name = entry.file_name();
                let name = name.to_string_lossy().to_string();
                if is_editable(&name) {
                    candidates.push(name);
                }
            }
        }
    }
    if let Ok(entries) = fs::read_dir(server.join("config")) {
        for entry in entries.flatten() {
            if entry.path().is_file() {
                let name = entry.file_name();
                let name = name.to_string_lossy().to_string();
                if is_editable(&name) {
                    candidates.push(format!("config/{name}"));
                }
            }
        }
    }
    candidates.sort();
    let mut files = Vec::new();
    for name in candidates {
        if files.len() >= 100 {
            break;
        }
        let full = config_path(server, &name)?;
        let metadata = match fs::metadata(&full) {
            Ok(metadata) if metadata.len() <= CONFIG_MAX_BYTES => metadata,
            _ => continue,
        };
        let _ = metadata;
        let content = fs::read_to_string(&full)?;
        files.push(ConfigFileView { name, content });
    }
    Ok(files)
}

pub fn read_config_file(server: &Path, name: &str) -> AppResult<String> {
    let full = config_path(server, name)?;
    let metadata = fs::metadata(&full).map_err(|_| AppError::new("SERVER_CONFIG_FILE", "Файл конфигурации не найден"))?;
    if !metadata.is_file() {
        return Err(AppError::new("SERVER_CONFIG_FILE", "Файл конфигурации не найден"));
    }
    if metadata.len() > CONFIG_MAX_BYTES {
        return Err(AppError::new("SERVER_CONFIG_LARGE", "Файл больше 256 КиБ — открой его в папке сервера."));
    }
    Ok(fs::read_to_string(&full)?)
}

pub fn write_config_file(server: &Path, name: &str, content: &str) -> AppResult<()> {
    let full = config_path(server, name)?;
    if content.len() as u64 > CONFIG_MAX_BYTES {
        return Err(AppError::new("SERVER_CONFIG_LARGE", "Файл больше 256 КиБ."));
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(full, content)?;
    Ok(())
}

/// Same ids and values as `SERVER_PRESETS` in the shared module.
fn preset_properties(id: &str) -> Option<Vec<(&'static str, &'static str)>> {
    match id {
        "vanilla" => Some(vec![
            ("online-mode", "false"), ("motd", "ChaldLauncher"), ("spawn-protection", "0"),
        ]),
        "offline" => Some(vec![
            ("online-mode", "false"), ("white-list", "false"), ("enforce-whitelist", "false"),
            ("allow-flight", "true"), ("spawn-animals", "true"),
        ]),
        "performance" => Some(vec![
            ("online-mode", "false"), ("view-distance", "6"), ("simulation-distance", "6"),
            ("entity-broadcast-range-percentage", "80"), ("network-compression-threshold", "256"),
        ]),
        "creative" => Some(vec![
            ("online-mode", "false"), ("gamemode", "1"), ("allow-flight", "true"),
            ("enable-command-block", "true"), ("spawn-protection", "0"),
        ]),
        _ => None,
    }
}

fn properties_with(base: &str, values: &[(&str, &str)]) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in base.lines() {
        let trimmed = line.trim_start();
        let Some((key, _)) = trimmed.split_once('=') else { continue };
        let key = key.trim();
        if key.is_empty() || values.iter().any(|(k, _)| *k == key) || seen.contains(key) {
            continue;
        }
        seen.insert(key.to_string());
        lines.push(line.to_string());
    }
    for (key, value) in values {
        lines.push(format!("{key}={value}"));
    }
    format!("{}\n", lines.join("\n"))
}

pub fn apply_config_preset(server: &Path, preset_id: &str) -> AppResult<Vec<String>> {
    let values = preset_properties(preset_id)
        .ok_or_else(|| AppError::new("SERVER_PRESET", "Неизвестный пресет конфигурации"))?;
    fs::create_dir_all(server)?;
    let file = paths::resolve_inside(server, &["server.properties"])?;
    let current = fs::read_to_string(&file).unwrap_or_default();
    fs::write(&file, properties_with(&current, &values))?;
    fs::write(paths::resolve_inside(server, &["eula.txt"])?, "eula=true\n")?;
    Ok(vec!["server.properties".to_string()])
}

/// Used by the dispatcher to report the preset as JSON.
pub fn preset_result(files: Vec<String>) -> Value {
    serde_json::to_value(files).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_paths_are_restricted_to_known_text_files() {
        assert!(is_editable("server.properties"));
        assert!(is_editable("config/ftbquests.properties"));
        assert!(!is_editable("eula.txt"));
        assert!(!is_editable("server.jar"));
        assert!(!is_editable("../../etc/passwd"));
    }

    #[test]
    fn every_preset_forces_offline_mode_and_keeps_unknown_keys() {
        for id in ["vanilla", "offline", "performance", "creative"] {
            let dir = tempfile::tempdir().unwrap();
            fs::write(dir.path().join("server.properties"), "online-mode=true\nmotd=Old\nview-distance=10\n").unwrap();
            let changed = apply_config_preset(dir.path(), id).unwrap();
            assert_eq!(changed, vec!["server.properties"]);
            let text = fs::read_to_string(dir.path().join("server.properties")).unwrap();
            assert!(text.contains("online-mode=false"));
            assert!(text.contains("view-distance=10") || id == "performance");
            if id == "vanilla" {
                assert!(!text.contains("motd=Old"));
            } else {
                assert!(text.contains("motd=Old"));
            }
        }
    }

    #[test]
    fn rejects_unknown_preset() {
        assert!(apply_config_preset(Path::new("/tmp"), "hack").is_err());
    }
}
