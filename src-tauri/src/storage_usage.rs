//! «Настройки → Лаунчер»: how much disk space the launcher takes, and safe cleanup.
use std::fs;
use std::path::{Path, PathBuf};

/// Size of a file or a folder. Symlinks are not followed.
pub fn size_of(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else { return 0 };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let Ok(entries) = fs::read_dir(path) else { return 0 };
    entries.flatten().map(|e| size_of(&e.path())).sum()
}

fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).map(|m| m.is_dir()).unwrap_or(false)
}

/// `logs` and `crash-reports` of every instance that is not running.
fn log_dirs(instances: &Path, running: &[String]) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(instances) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.path().join("instance.json").is_file())
        .filter(|e| !running.iter().any(|id| e.file_name().to_string_lossy() == id.as_str()))
        .filter(|e| is_real_dir(&e.path().join(".minecraft")))
        .flat_map(|e| ["logs", "crash-reports"].map(|d| e.path().join(".minecraft").join(d)))
        .filter(|p| is_real_dir(p))
        .collect()
}

pub struct Usage {
    pub total: u64,
    pub cache: u64,
    pub updates: u64,
    pub logs: u64,
    pub instances: u64,
    pub shared: u64,
    pub other: u64,
}

pub fn usage(data: &Path, instances: &Path) -> Usage {
    let cache = size_of(&data.join("cache"));
    let updates = size_of(&data.join("updates"));
    let shared = size_of(&data.join("shared"));
    let logs: u64 = log_dirs(instances, &[]).iter().map(|p| size_of(p)).sum();
    let all_instances = size_of(instances);
    // the instances folder can be moved outside the data folder in the settings
    let outside = if instances.starts_with(data) { 0 } else { all_instances };
    let total = size_of(data) + outside;
    Usage {
        total,
        cache,
        updates,
        logs,
        instances: all_instances.saturating_sub(logs),
        shared,
        other: total.saturating_sub(cache + updates + shared + all_instances),
    }
}

/// Removes what is inside the folder and keeps the folder. Returns the freed bytes.
fn empty_dir(dir: &Path) -> u64 {
    if !is_real_dir(dir) {
        return 0;
    }
    let before = size_of(dir);
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            // a file that is busy stays; it is not counted as freed
            let _ = if is_real_dir(&path) { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
        }
    }
    before.saturating_sub(size_of(dir))
}

/// `target` is one of `cache`, `updates`, `logs`; anything else removes nothing.
pub fn clean(data: &Path, instances: &Path, target: &str, running: &[String]) -> Option<u64> {
    match target {
        "cache" => Some(empty_dir(&data.join("cache"))),
        "updates" => Some(empty_dir(&data.join("updates"))),
        "logs" => Some(log_dirs(instances, running).iter().map(|p| empty_dir(p)).sum()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_only_what_is_safe() {
        let root = std::env::temp_dir().join(format!("chald-storage-{}", std::process::id()));
        let inst = root.join("instances");
        for file in ["cache/files/a", "instances/a/instance.json", "instances/a/.minecraft/logs/l", "instances/a/.minecraft/saves/w", "instances/b/instance.json", "instances/b/.minecraft/logs/l"] {
            let p = root.join(file);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"12345").unwrap();
        }
        assert_eq!(usage(&root, &inst).total, 30);
        assert_eq!(clean(&root, &inst, "logs", &["b".to_string()]), Some(5));
        assert_eq!(clean(&root, &inst, "cache", &[]), Some(5));
        assert_eq!(clean(&root, &inst, "instances", &[]), None);
        assert!(inst.join("a/.minecraft/saves/w").is_file());
        assert!(inst.join("b/.minecraft/logs/l").is_file());
        fs::remove_dir_all(root).unwrap();
    }
}
