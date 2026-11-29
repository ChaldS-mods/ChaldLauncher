//! Incremental sync of an instance into a server folder. Порт `src/shared/serverSync.ts`
//! и `src/main/serverHost.ts`: копируются только новые/изменённые файлы, локальные правки
//! конфигов на сервере сохраняются, клиентские моды не попадают на выделенный сервер.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::errors::AppResult;
use crate::paths;

pub const SYNC_MANIFEST: &str = "chald-sync.json";
const STATE_FILE: &str = "chald-server.json";

/// Client/render-only mods: same markers as `CLIENT_ONLY_MOD_MARKERS` in the shared module.
/// A marker must start the file name, so a modpack core with "iris" in the middle is kept.
const CLIENT_ONLY_MOD_MARKERS: &[&str] = &[
    "oculus",
    "iris",
    "embeddium",
    "sodium",
    "optifine",
    "dynamiclights",
    "xaeros", // Xaero's Minimap / World Map / Better PVP — all client-side
    "journeymap",
    "inventoryhud",
    "fancymenu",
    "driploadingscreen",
    "itemphysic",
    "cubeswithoutborders",
    "blur",
    "3dskinlayers",
    "entityculling",
];

pub fn is_client_only_mod(name: &str) -> bool {
    let normalized: String = name
        .to_ascii_lowercase()
        .chars()
        .filter(|ch| !ch.is_whitespace() && !matches!(ch, '-' | '_' | '\''))
        .collect();
    CLIENT_ONLY_MOD_MARKERS.iter().any(|marker| normalized.starts_with(marker))
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSyncResult {
    pub copied: usize,
    pub updated: usize,
    pub preserved: usize,
    pub removed: usize,
    pub skipped_mods: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncEntry {
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub mtime: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(default)]
    pub dst_size: u64,
    #[serde(default)]
    pub dst_mtime: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncManifest {
    pub version: u32,
    #[serde(default)]
    pub files: BTreeMap<String, SyncEntry>,
}

impl Default for SyncManifest {
    fn default() -> Self {
        Self { version: 1, files: BTreeMap::new() }
    }
}

/// Result plus the touched top-level names, used for the server console log.
#[derive(Debug, Default)]
pub struct SyncReport {
    pub touched: Vec<String>,
    pub result: ServerSyncResult,
}

#[derive(Debug, Clone)]
struct SourceEntry {
    rel: String,
    abs: PathBuf,
    size: u64,
    mtime: u64,
    target: Option<String>,
    is_dir: bool,
}

/// Nanosecond precision: a local edit made right after the copy must still be detected.
fn mtime_ns(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos() as u64)
        .unwrap_or(0)
}

fn skip_top(name: &str) -> bool {
    const SKIP: &[&str] = &[
        "saves", "logs", "crash-reports", "versions", "assets", "libraries", "native",
        "server.properties", "eula.txt", "user_jvm_args.txt", STATE_FILE, SYNC_MANIFEST,
    ];
    SKIP.iter().any(|item| name.eq_ignore_ascii_case(item))
        || name.to_ascii_lowercase().ends_with(".jar")
}

fn collect_source(
    game_dir: &Path,
    prefix: &str,
    result: &mut ServerSyncResult,
    out: &mut Vec<SourceEntry>,
) -> AppResult<()> {
    let dir = if prefix.is_empty() {
        game_dir.to_path_buf()
    } else {
        let parts: Vec<&str> = prefix.split('/').collect();
        paths::resolve_inside(game_dir, &parts)?
    };
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy().to_string();
        let rel = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
        let top = rel.split('/').next().unwrap_or("");
        if prefix.is_empty() && skip_top(&name) {
            continue;
        }
        if top == "mods" && is_client_only_mod(&name) {
            result.skipped_mods.push(name);
            continue;
        }
        let abs = paths::resolve_inside(&dir, &[&name])?;
        let metadata = match fs::symlink_metadata(&abs) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let file_type = metadata.file_type();
        if file_type.is_symlink() {
            let target = match fs::read_link(&abs) {
                Ok(target) => target,
                Err(_) => continue,
            };
            let resolved = if target.is_relative() {
                abs.parent()
                    .and_then(|parent| fs::canonicalize(parent.join(&target)).ok())
                    .unwrap_or(target)
            } else {
                target
            };
            let is_dir = fs::metadata(&abs).map(|meta| meta.is_dir()).unwrap_or(true);
            out.push(SourceEntry {
                rel, abs, size: 0, mtime: 0, target: Some(resolved.to_string_lossy().to_string()), is_dir,
            });
            continue;
        }
        if metadata.is_dir() {
            collect_source(game_dir, &rel, result, out)?;
            continue;
        }
        if !metadata.is_file() {
            continue;
        }
        out.push(SourceEntry { rel, abs, size: metadata.len(), mtime: mtime_ns(&metadata), target: None, is_dir: false });
    }
    Ok(())
}

fn same_dst(entry: &SyncEntry, metadata: &fs::Metadata) -> bool {
    if entry.target.is_some() {
        // The caller compares the link target as well (Metadata cannot carry it).
        return metadata.file_type().is_symlink();
    }
    metadata.is_file() && entry.dst_size == metadata.len() && entry.dst_mtime == mtime_ns(metadata)
}

fn create_link(target: &Path, dst: &Path, is_dir: bool) -> AppResult<()> {
    #[cfg(unix)]
    {
        if is_dir {
            std::os::unix::fs::symlink(target, dst)?;
        } else {
            std::os::unix::fs::symlink(target, dst)?;
        }
    }
    #[cfg(windows)]
    {
        if is_dir {
            std::os::windows::fs::symlink_dir(target, dst)?;
        } else {
            std::os::windows::fs::symlink_file(target, dst)?;
        }
    }
    #[cfg(not(any(unix, windows)))]
    let _ = (target, dst, is_dir);
    Ok(())
}

/// An old symlink in a parent folder would make us write outside the server directory.
fn clear_link_ancestors(server: &Path, dst: &Path, manifest: &mut SyncManifest) -> AppResult<()> {
    let mut current = dst.parent();
    while let Some(dir) = current {
        if dir == server {
            break;
        }
        if let Ok(metadata) = fs::symlink_metadata(dir) {
            if metadata.file_type().is_symlink() {
                fs::remove_file(dir)?;
                let prefix = dir
                    .strip_prefix(server)
                    .map(|rel| format!("{}/", rel.to_string_lossy()))
                    .unwrap_or_default();
                manifest.files.retain(|key, _| !key.starts_with(&prefix));
                return Ok(());
            }
        }
        current = dir.parent();
    }
    Ok(())
}

fn remove_if_exists(path: &Path, metadata: &fs::Metadata) -> AppResult<()> {
    if metadata.is_dir() && !metadata.file_type().is_symlink() {
        fs::remove_dir_all(path)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// Mirrors `syncInstanceContent` from the Electron host.
pub fn sync_instance_content(game_dir: &Path, server: &Path, force: bool) -> AppResult<SyncReport> {
    fs::create_dir_all(server)?;
    let mut report = SyncReport::default();
    let manifest_path = server.join(SYNC_MANIFEST);
    let mut manifest: SyncManifest = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .filter(|manifest: &SyncManifest| manifest.version == 1)
        .unwrap_or_default();
    let mut source: Vec<SourceEntry> = Vec::new();
    collect_source(game_dir, "", &mut report.result, &mut source)?;

    let mut touched: BTreeSet<String> = BTreeSet::new();
    let mut present: BTreeSet<String> = BTreeSet::new();
    for item in &source {
        present.insert(item.rel.clone());
        let top = item.rel.split('/').next().unwrap_or("").to_string();
        let parts: Vec<&str> = item.rel.split('/').collect();
        let dst = paths::resolve_inside(server, &parts)?;
        let old = manifest.files.get(&item.rel).cloned();
        let current = fs::symlink_metadata(&dst).ok();
        let source_same = old.as_ref().map_or(false, |old| {
            old.size == item.size
                && old.mtime == item.mtime
                && old.target.as_deref() == item.target.as_deref()
        });
        let unchanged = source_same
            && current.as_ref().map_or(false, |current| {
                if let Some(target) = &old.as_ref().unwrap().target {
                    current.file_type().is_symlink()
                        && fs::read_link(&dst).map(|link| link.to_string_lossy() == *target).unwrap_or(false)
                } else {
                    same_dst(old.as_ref().unwrap(), current)
                }
            });
        // An unchanged copy never needs to be written, even on a forced sync.
        if unchanged {
            continue;
        }
        if source_same && current.as_ref().map_or(false, |current| current.is_file()) && !force {
            report.result.preserved += 1;
            continue;
        }

        clear_link_ancestors(server, &dst, &mut manifest)?;
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        if let Some(current) = &current {
            remove_if_exists(&dst, current)?;
        }
        if let Some(target) = &item.target {
            create_link(Path::new(target), &dst, item.is_dir)?;
            manifest.files.insert(item.rel.clone(), SyncEntry {
                size: 0, mtime: 0, target: Some(target.clone()), dst_size: 0, dst_mtime: 0,
            });
        } else {
            fs::copy(&item.abs, &dst)?;
            let copied = fs::metadata(&dst)?;
            manifest.files.insert(item.rel.clone(), SyncEntry {
                size: item.size, mtime: item.mtime, target: None,
                dst_size: copied.len(), dst_mtime: mtime_ns(&copied),
            });
        }
        touched.insert(top);
        if old.is_some() { report.result.updated += 1; } else { report.result.copied += 1; }
    }

    let stale: Vec<String> = manifest.files.keys().filter(|rel| !present.contains(*rel)).cloned().collect();
    for rel in stale {
        let parts: Vec<&str> = rel.split('/').collect();
        let dst = paths::resolve_inside(server, &parts)?;
        let old = &manifest.files[&rel];
        match fs::symlink_metadata(&dst) {
            Ok(current) => {
                let unchanged = if let Some(target) = &old.target {
                    current.file_type().is_symlink()
                        && fs::read_link(&dst).map(|link| link.to_string_lossy() == *target).unwrap_or(false)
                } else {
                    same_dst(old, &current)
                };
                if !force && !unchanged {
                    report.result.preserved += 1;
                    continue;
                }
                remove_if_exists(&dst, &current)?;
            }
            Err(_) => {
                manifest.files.remove(&rel);
                continue;
            }
        }
        manifest.files.remove(&rel);
        report.result.removed += 1;
        touched.insert(rel.split('/').next().unwrap_or("").to_string());
    }

    // Remove client-only jars left in the server folder by older launcher versions.
    let mods = server.join("mods");
    if let Ok(entries) = fs::read_dir(&mods) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy().to_string();
            if !is_client_only_mod(&name) {
                continue;
            }
            let path = paths::resolve_inside(&mods, &[&name])?;
            if let Ok(metadata) = fs::symlink_metadata(&path) {
                remove_if_exists(&path, &metadata)?;
            }
            if !report.result.skipped_mods.contains(&name) {
                report.result.skipped_mods.push(name);
            }
            touched.insert("mods".to_string());
        }
    }

    fs::write(&manifest_path, serde_json::to_vec_pretty(&manifest)?)?;
    report.touched = touched.into_iter().collect();
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_only_markers_ignore_separators_and_case() {
        assert!(is_client_only_mod("Oculus-1.20.1.jar"));
        assert!(is_client_only_mod("Cubes_Without_Borders-forge.jar"));
        assert!(is_client_only_mod("ItemPhysicLite.jar"));
        assert!(is_client_only_mod("Sodium Extra 1.20.1.jar"));
        assert!(!is_client_only_mod("jei-1.20.1.jar"));
        assert!(!is_client_only_mod("my-iris-modpack-core.jar"));
    }

    #[test]
    fn sync_copies_once_then_only_changed_files() {
        let dir = tempfile::tempdir().unwrap();
        let game = dir.path().join(".minecraft");
        let server = dir.path().join("server");
        fs::create_dir_all(game.join("mods")).unwrap();
        fs::create_dir_all(game.join("config")).unwrap();
        fs::create_dir_all(game.join("saves")).unwrap();
        fs::write(game.join("mods/jei.jar"), b"mod").unwrap();
        fs::write(game.join("mods/Oculus.jar"), b"client").unwrap();
        fs::write(game.join("config/options.txt"), b"gui:0").unwrap();
        fs::write(game.join("saves/level.dat"), b"skip").unwrap();

        let first = sync_instance_content(&game, &server, false).unwrap();
        assert_eq!(first.result.copied, 2);
        assert!(first.result.skipped_mods.iter().any(|name| name == "Oculus.jar"));
        assert!(server.join("mods/jei.jar").exists());
        assert!(!server.join("mods/Oculus.jar").exists());

        let second = sync_instance_content(&game, &server, false).unwrap();
        assert_eq!(second.result.copied, 0);
        assert_eq!(second.result.updated, 0);

        // A local config edit survives the next sync.
        fs::write(server.join("config/options.txt"), b"gui:9").unwrap();
        let third = sync_instance_content(&game, &server, false).unwrap();
        assert_eq!(third.result.copied, 0);
        assert_eq!(fs::read(server.join("config/options.txt")).unwrap(), b"gui:9");

        // Force restores the instance copy.
        sync_instance_content(&game, &server, true).unwrap();
        assert_eq!(fs::read(server.join("config/options.txt")).unwrap(), b"gui:0");
    }

    #[test]
    fn sync_removes_stale_files_that_were_not_edited() {
        let dir = tempfile::tempdir().unwrap();
        let game = dir.path().join(".minecraft");
        let server = dir.path().join("server");
        fs::create_dir_all(game.join("config")).unwrap();
        fs::write(game.join("config/old.txt"), b"old").unwrap();
        sync_instance_content(&game, &server, false).unwrap();
        fs::remove_file(game.join("config/old.txt")).unwrap();
        let report = sync_instance_content(&game, &server, false).unwrap();
        assert_eq!(report.result.removed, 1);
        assert!(!server.join("config/old.txt").exists());
    }
}
