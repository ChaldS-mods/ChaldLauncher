use std::path::Path;

use crate::download::{download_file, is_file_valid, DownloadSpec};
use crate::errors::AppResult;
use crate::versions::compare_versions;

pub struct BuiltinMod {
    pub id: &'static str,
    pub file: &'static str,
    pub mc_version: &'static str,
    pub loader: &'static str,
    pub min_loader_version: &'static str,
    pub url: &'static str,
    pub sha1: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

pub const BUILTIN_MODS: &[BuiltinMod] = &[BuiltinMod {
    id: "chaldhud",
    file: "chaldhud-1.3.0.jar",
    mc_version: "1.21.1",
    loader: "neoforge",
    min_loader_version: "21.1.233",
    url: "https://github.com/ChaldS-mods/ChaldLauncher/releases/download/v1.1.3/chaldhud-1.3.0.jar",
    sha1: "fe987cf016f1599f464d3f73ab0ac436eccba2c9",
    sha256: "0208cc664e6d01bcd43f73d3dda7ba1d8cb6bd569735123f4dc1d8c372894045",
    size: 108_181,
}];

pub fn for_target(
    mc_version: &str,
    loader_type: &str,
    loader_version: Option<&str>,
) -> Vec<&'static BuiltinMod> {
    BUILTIN_MODS
        .iter()
        .filter(|m| {
            m.mc_version == mc_version
                && m.loader == loader_type
                && compare_versions(loader_version.unwrap_or_default(), m.min_loader_version) >= 0
        })
        .collect()
}

/// Downloads the launcher's own mods into an instance; existing valid copies are kept.
pub async fn install_for_instance(
    game_dir: &Path,
    mc_version: &str,
    loader_type: &str,
    loader_version: Option<&str>,
) -> AppResult<Vec<String>> {
    let mods = for_target(mc_version, loader_type, loader_version);
    if mods.is_empty() {
        return Ok(Vec::new());
    }
    let mods_dir = game_dir.join("mods");
    std::fs::create_dir_all(&mods_dir)?;
    let mut installed = Vec::new();
    for m in mods {
        let dest = mods_dir.join(m.file);
        if !is_file_valid(&dest, Some(m.size), Some(m.sha1), Some(m.sha256)) {
            download_file(
                &DownloadSpec {
                    url: m.url.to_string(),
                    dest: dest.clone(),
                    sha1: Some(m.sha1.to_string()),
                    sha256: Some(m.sha256.to_string()),
                    size: Some(m.size),
                    purpose: format!("builtin:{}", m.id),
                },
                |_| {},
            )
            .await?;
        }
        installed.push(m.file.to_string());
    }
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chaldhud_matches_neoforge_1211() {
        let mods = for_target("1.21.1", "neoforge", Some("21.1.268"));
        assert_eq!(mods.len(), 1);
        assert_eq!(mods[0].id, "chaldhud");
    }

    #[test]
    fn chaldhud_skips_other_targets() {
        assert!(for_target("1.20.1", "neoforge", Some("21.1.268")).is_empty());
        assert!(for_target("1.21.1", "forge", Some("21.1.268")).is_empty());
        assert!(for_target("1.21.1", "neoforge", Some("21.1.100")).is_empty());
    }
}
