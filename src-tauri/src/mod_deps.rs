//! Local dependency audit: reads mod manifests inside `.minecraft/mods`.
//!
//! CurseForge/Modrinth metadata is not always complete. NeoForge mods declare their real
//! requirements, version ranges and incompatibilities in `META-INF/neoforge.mods.toml` — and that
//! is the data the game itself uses. This module reads the jars themselves, so it is fast enough
//! to call from the agent and gives Chaldi the exact ids it has to install or remove.

use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read, Seek};
use std::path::Path;

use serde_json::{json, Value};

use crate::errors::AppResult;

/// Loader/library ids that are not separate mod jars.
const IGNORED: &[&str] = &[
    "fabric",
    "fabricloader",
    "fabric_loader",
    "quilt",
    "quilt_loader",
    "forge",
    "neoforge",
    "java",
];

fn ignored(id: &str) -> bool {
    let id = id.trim().to_lowercase();
    IGNORED.contains(&id.as_str())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Required,
    Optional,
    Incompatible,
}

#[derive(Clone, Debug)]
struct Dep {
    id: String,
    kind: Kind,
    range: String,
}

#[derive(Clone, Debug)]
struct Manifest {
    file: String,
    id: Option<String>,
    version: String,
    deps: Vec<Dep>,
    /// A jar-in-jar dependency: it satisfies requirements but is not a separate load-set entry.
    embedded: bool,
}

/// Manifests inside a mod jar. NeoForge keeps its manifest under META-INF; without that path the
/// audit silently sees zero dependencies on modern NeoForge.
const MANIFEST_PATHS: &[&str] = &[
    "META-INF/neoforge.mods.toml",
    "neoforge.mods.toml",
    "META-INF/mods.toml",
    "mods.toml",
    "fabric.mod.json",
    "quilt.mod.json",
    "mcmod.info",
];

fn clean_value(raw: &str) -> String {
    raw.trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_string()
}

fn push_dep(deps: &mut Vec<Dep>, id: &str, kind: Kind, range: &str) {
    let id = id.trim();
    if id.is_empty() || ignored(id) { return; }
    if deps.iter().any(|d| d.id.eq_ignore_ascii_case(id) && d.kind == kind) { return; }
    deps.push(Dep { id: id.to_string(), kind, range: range.trim().to_string() });
}

/// Parses `neoforge.mods.toml` / `mods.toml`, including `type = "incompatible"` and version ranges.
fn parse_toml(text: &str) -> (Option<String>, String, Vec<Dep>) {
    let mut own_id: Option<String> = None;
    let mut own_version = String::new();
    let mut deps = Vec::new();
    let mut section = String::new();
    let mut pending: Option<Dep> = None;

    let flush = |deps: &mut Vec<Dep>, pending: &mut Option<Dep>| {
        if let Some(dep) = pending.take() {
            push_dep(deps, &dep.id, dep.kind, &dep.range);
        }
    };

    for line in text.lines() {
        let line = line.split('#').next().unwrap_or("").trim();
        if line.is_empty() { continue; }
        if line.starts_with("[[") && line.ends_with("]]") {
            flush(&mut deps, &mut pending);
            section = line[2..line.len() - 2].trim().to_string();
            if let Some(id) = section.strip_prefix("dependencies.") {
                pending = Some(Dep {
                    id: id.trim().trim_matches('"').to_string(),
                    kind: Kind::Required,
                    range: String::new(),
                });
            }
            continue;
        }
        if line.starts_with('[') {
            flush(&mut deps, &mut pending);
            section.clear();
            continue;
        }
        let Some((key, raw)) = line.split_once('=') else { continue };
        let key = key.trim();
        let value = clean_value(raw);
        if section.starts_with("dependencies.") {
            if pending.is_none() {
                pending = Some(Dep { id: String::new(), kind: Kind::Required, range: String::new() });
            }
            let dep = pending.as_mut().unwrap();
            match key {
                "modId" | "modid" => dep.id = value,
                "versionRange" => dep.range = value,
                "type" => {
                    dep.kind = match value.to_ascii_lowercase().as_str() {
                        "incompatible" => Kind::Incompatible,
                        "optional" => Kind::Optional,
                        _ => Kind::Required,
                    };
                }
                // Legacy Forge manifest: `mandatory = false` means optional.
                "mandatory" if dep.kind != Kind::Incompatible => {
                    if !value.eq_ignore_ascii_case("true") { dep.kind = Kind::Optional; }
                }
                _ => {}
            }
        } else if section == "mods" {
            match key {
                "modId" | "modid" if own_id.is_none() => own_id = Some(value),
                "version" if own_version.is_empty() => own_version = value,
                _ => {}
            }
        }
    }
    flush(&mut deps, &mut pending);
    (own_id, own_version, deps)
}

fn parse_json_manifest(text: &str) -> (Option<String>, String, Vec<Dep>) {
    let Ok(value) = serde_json::from_str::<Value>(text) else { return (None, String::new(), Vec::new()) };
    let mut deps = Vec::new();
    // fabric.mod.json
    let own_id = value.get("id").and_then(Value::as_str).map(str::to_string);
    let own_version = value.get("version").and_then(Value::as_str).unwrap_or("").to_string();
    if let Some(depends) = value.get("depends") {
        match depends {
            Value::Object(map) => {
                for (key, range) in map {
                    push_dep(&mut deps, key, Kind::Required, range.as_str().unwrap_or(""));
                }
            }
            Value::Array(list) => {
                for item in list {
                    if let Some(id) = item.get("id").and_then(Value::as_str) {
                        push_dep(&mut deps, id, Kind::Required,
                            item.get("version").and_then(Value::as_str).unwrap_or(""));
                    }
                }
            }
            _ => {}
        }
    }
    // quilt.mod.json nests the same data under quilt_loader.
    if let Some(loader) = value.get("quilt_loader") {
        if let Some(depends) = loader.get("depends").and_then(Value::as_array) {
            for item in depends {
                if let Some(id) = item.get("id").and_then(Value::as_str) {
                    push_dep(&mut deps, id, Kind::Required,
                        item.get("version").and_then(Value::as_str).unwrap_or(""));
                }
            }
        }
    }
    // mcmod.info is an array of objects with requiredMods.
    for item in value.as_array().into_iter().flatten() {
        if let Some(list) = item.get("requiredMods").and_then(Value::as_array) {
            for id in list.iter().filter_map(Value::as_str) {
                push_dep(&mut deps, id, Kind::Required, "");
            }
        }
    }
    (own_id, own_version, deps)
}

fn manifest_from<R: Read + Seek>(archive: &mut zip::ZipArchive<R>, file: String) -> Manifest {
    for name in MANIFEST_PATHS {
        let Ok(mut entry) = archive.by_name(name) else { continue };
        let mut text = String::new();
        if entry.read_to_string(&mut text).is_err() { continue; }
        let (id, version, deps) = if name.ends_with(".toml") {
            parse_toml(&text)
        } else {
            parse_json_manifest(&text)
        };
        return Manifest { file, id, version, deps, embedded: false };
    }
    Manifest { file, id: None, version: String::new(), deps: Vec::new(), embedded: false }
}

fn read_jar(path: &Path) -> Manifest {
    let file = path.file_name().unwrap_or_default().to_string_lossy().to_string();
    let empty = Manifest { file: file.clone(), id: None, version: String::new(), deps: Vec::new(), embedded: false };
    let Ok(opened) = fs::File::open(path) else { return empty };
    let Ok(mut archive) = zip::ZipArchive::new(opened) else { return empty };
    manifest_from(&mut archive, file)
}

/// NeoForge adds jar-in-jar mods to the load set (e.g. Create ships Flywheel and Ponder).
/// Reading their manifests prevents the audit from asking the user to install mods that are
/// already embedded — and from disabling working jars because of a false "missing" dependency.
fn read_embedded(path: &Path) -> Vec<Manifest> {
    let outer = path.file_name().unwrap_or_default().to_string_lossy().to_string();
    let Ok(opened) = fs::File::open(path) else { return Vec::new() };
    let Ok(mut archive) = zip::ZipArchive::new(opened) else { return Vec::new() };
    let nested: Vec<String> = archive.file_names()
        .filter(|name| {
            let lower = name.to_lowercase();
            (lower.starts_with("meta-inf/jarjar/") || lower.starts_with("meta-inf/jars/"))
                && lower.ends_with(".jar")
        })
        .map(str::to_string)
        .collect();
    let mut out = Vec::new();
    for name in nested {
        let Ok(mut entry) = archive.by_name(&name) else { continue };
        let mut bytes = Vec::new();
        if entry.read_to_end(&mut bytes).is_err() { continue; }
        let Ok(mut inner) = zip::ZipArchive::new(Cursor::new(bytes)) else { continue };
        let mut manifest = manifest_from(&mut inner, format!("{outer}::{name}"));
        if manifest.id.is_some() {
            manifest.embedded = true;
            out.push(manifest);
        }
    }
    out
}

pub fn cmp_versions(left: &str, right: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let tokens = |text: &str| -> Vec<String> {
        let mut out = Vec::new();
        let mut current = String::new();
        for ch in text.chars() {
            if ch.is_ascii_alphanumeric() {
                current.push(ch);
            } else if !current.is_empty() {
                out.push(std::mem::take(&mut current));
            }
        }
        if !current.is_empty() { out.push(current); }
        out
    };
    let a = tokens(left);
    let b = tokens(right);
    for i in 0..a.len().max(b.len()) {
        match (a.get(i), b.get(i)) {
            (Some(x), Some(y)) => {
                if x == y { continue; }
                let order = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(nx), Ok(ny)) => nx.cmp(&ny),
                    (Ok(_), Err(_)) => Ordering::Greater,
                    (Err(_), Ok(_)) => Ordering::Less,
                    _ => x.cmp(y),
                };
                if order != Ordering::Equal { return order; }
            }
            (Some(_), None) => return Ordering::Greater,
            (None, Some(_)) => return Ordering::Less,
            (None, None) => break,
        }
    }
    Ordering::Equal
}

/// Maven-style bracket range: `[a,b)`, `[a,b]`, `(a,b)`, `(a,b]`, `[a,)`, `(,b]`, `[a]`.
fn bracket_matches(version: &str, range: &str) -> bool {
    use std::cmp::Ordering;
    let (left_open, right_open) = (range.starts_with('('), range.ends_with(')'));
    if !(range.starts_with('[') || left_open) || !(range.ends_with(']') || right_open) {
        return cmp_versions(version, range) == Ordering::Equal;
    }
    let inner = &range[1..range.len() - 1];
    let Some((low, high)) = inner.split_once(',') else {
        return cmp_versions(version, inner) == Ordering::Equal;
    };
    let low = low.trim();
    let high = high.trim();
    if !low.is_empty() {
        let ord = cmp_versions(version, low);
        if ord == Ordering::Less || (ord == Ordering::Equal && left_open) {
            return false;
        }
    }
    if !high.is_empty() {
        let ord = cmp_versions(version, high);
        if ord == Ordering::Greater || (ord == Ordering::Equal && right_open) {
            return false;
        }
    }
    true
}

/// Mod manifests use both bracket ranges and plain constraints (`>=1.1.20 <1.2.0`, `>=6.0.4`).
fn range_matches(version: &str, range: &str) -> bool {
    use std::cmp::Ordering;
    let range = range.trim();
    if range.is_empty() || range == "*" { return true; }
    // Some jars ship an unresolved `${file.jarVersion}` literal. That is not a real version;
    // treating it as a mismatch would disable working mods.
    if version.is_empty() || version.contains("${") { return true; }
    if range.starts_with('[') || range.starts_with('(') {
        return bracket_matches(version, range);
    }
    range.split_whitespace().all(|token| {
        if let Some(rest) = token.strip_prefix(">=") {
            cmp_versions(version, rest) != Ordering::Less
        } else if let Some(rest) = token.strip_prefix("<=") {
            cmp_versions(version, rest) != Ordering::Greater
        } else if let Some(rest) = token.strip_prefix('>') {
            cmp_versions(version, rest) == Ordering::Greater
        } else if let Some(rest) = token.strip_prefix('<') {
            cmp_versions(version, rest) == Ordering::Less
        } else {
            cmp_versions(version, token) == Ordering::Equal
        }
    })
}

/// NeoForge treats `[1.21]` as "any 1.21.x" (its own mods.toml template says so), so comparing
/// the full patch string produces false mismatches for perfectly valid mods. Compare the
/// major.minor family instead, which matches what the game actually enforces.
fn game_version_matches(actual: &str, range: &str) -> bool {
    use std::cmp::Ordering;
    let minor = |value: &str| -> String {
        let numbers: Vec<&str> = value.split('.')
            .take(2)
            .map(|part| part.trim_matches(|c: char| !c.is_ascii_digit()))
            .filter(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
            .collect();
        numbers.join(".")
    };
    let actual = minor(actual);
    if actual.is_empty() || range.trim().is_empty() || range.trim() == "*" { return true; }
    let mut minors: Vec<String> = Vec::new();
    let mut current = String::new();
    for ch in range.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_digit() || ch == '.' {
            current.push(ch);
        } else if !current.is_empty() {
            let value = minor(&current);
            if !value.is_empty() && !minors.contains(&value) { minors.push(value); }
            current.clear();
        }
    }
    if minors.iter().any(|value| value == &actual) { return true; }
    let lo = minors.iter().min_by(|a, b| cmp_versions(a, b));
    let hi = minors.iter().max_by(|a, b| cmp_versions(a, b));
    match (lo, hi) {
        (Some(lo), Some(hi)) => cmp_versions(&actual, lo) != Ordering::Less
            && cmp_versions(&actual, hi) != Ordering::Greater,
        _ => true,
    }
}

/// Files that declare a dependency are reported in `declared`; missing ids are in `missing`.
/// `conflicts` and `versionMismatches` come from the manifest's own `type`/`versionRange` fields —
/// exactly what NeoForge uses when it refuses to load the modpack. `game_version` lets us check
/// `minecraft` ranges against the actual game version (e.g. `[1.20.6,1.20.6]` on 1.21.1).
pub fn scan_with_version(game_dir: &Path, game_version: Option<&str>) -> AppResult<Value> {
    let mods_dir = game_dir.join("mods");
    let entries = match fs::read_dir(&mods_dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(json!({
            "installedMods": [], "installedModIds": [], "declared": [],
            "missing": [], "conflicts": [], "versionMismatches": [], "duplicates": [], "ok": true,
        })),
    };
    // Repair renames broken jars to `.jar.disabled`; the game ignores them and so must we.
    let paths: Vec<_> = entries.flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension()
            .is_some_and(|ext| ext.to_string_lossy().eq_ignore_ascii_case("jar")))
        .collect();
    let mut manifests: Vec<Manifest> = paths.iter().map(|path| read_jar(path))
        .filter(|manifest| manifest.id.is_some() || !manifest.deps.is_empty())
        .collect();
    for path in &paths {
        manifests.extend(read_embedded(path));
    }

    let mut installed: HashMap<String, (String, String)> = HashMap::new(); // id -> (version, file)
    let mut by_id: HashMap<String, Vec<(String, String)>> = HashMap::new();
    // `minecraft` has no jar, but mods still declare it as a dependency. When we know the
    // instance version we treat it as installed, so `[1.20.6,1.20.6]` on a 1.21.1 instance is
    // reported as an incompatible version rather than a missing mod.
    if let Some(version) = game_version.filter(|v| !v.trim().is_empty()) {
        installed.insert("minecraft".to_string(), (version.to_string(), String::new()));
    }
    for manifest in &manifests {
        if let Some(id) = &manifest.id {
            let key = id.to_lowercase();
            if !manifest.embedded {
                by_id.entry(key.clone()).or_default()
                    .push((manifest.version.clone(), manifest.file.clone()));
            }
            // Prefer the newest version; always prefer a standalone jar over an embedded copy.
            let embedded_current = installed.get(&key)
                .is_some_and(|(_, file)| file.contains("::"));
            let better = if embedded_current && !manifest.embedded {
                true
            } else {
                installed.get(&key)
                    .map(|(current, _)| cmp_versions(&manifest.version, current) == std::cmp::Ordering::Greater)
                    .unwrap_or(true)
            };
            if better {
                installed.insert(key, (manifest.version.clone(), manifest.file.clone()));
            }
        }
    }
    let mut duplicates = Vec::new();
    for (id, versions) in &by_id {
        if versions.len() > 1 {
            duplicates.push(json!({
                "modId": id,
                "installed": versions.iter().map(|(version, file)| json!({
                    "version": version, "file": file,
                })).collect::<Vec<_>>(),
            }));
        }
    }
    duplicates.sort_by(|a, b| a["modId"].as_str().cmp(&b["modId"].as_str()));

    let mut declared = Vec::new();
    let mut missing = Vec::new();
    let mut conflicts = Vec::new();
    let mut version_mismatches = Vec::new();
    for manifest in &manifests {
        // Embedded jars only satisfy other mods' requirements; auditing their own dependencies
        // would produce false "disable the outer jar" decisions.
        if manifest.embedded || manifest.deps.is_empty() { continue; }
        let owner = manifest.id.clone().unwrap_or_else(|| manifest.file.clone());
        declared.push(json!({
            "file": manifest.file,
            "modId": manifest.id,
            "version": manifest.version,
            "requires": manifest.deps.iter().filter(|d| d.kind == Kind::Required)
                .map(|d| json!({ "modId": d.id, "versionRange": d.range })).collect::<Vec<_>>(),
        }));
        for dep in &manifest.deps {
            let present = installed.get(&dep.id.to_lowercase()).cloned();
            if dep.id.eq_ignore_ascii_case("minecraft") {
                // `minecraft` is injected above only when the instance version is known;
                // otherwise skip it instead of reporting a false "missing" dependency.
                // NeoForge treats `[1.21]` as any 1.21.x, so compare the major.minor family.
                if let Some((installed_version, _)) = &present {
                    if !game_version_matches(installed_version, &dep.range) {
                        version_mismatches.push(json!({
                            "modId": "minecraft",
                            "installedVersion": installed_version,
                            "versionRange": dep.range,
                            "requiredBy": owner,
                            "file": manifest.file,
                        }));
                    }
                }
                continue;
            }
            if dep.kind == Kind::Optional {
                // NeoForge still enforces the range when the optional mod IS installed.
                if let Some((installed_version, _)) = present {
                    if !range_matches(&installed_version, &dep.range) {
                        version_mismatches.push(json!({
                            "modId": dep.id,
                            "installedVersion": installed_version,
                            "versionRange": dep.range,
                            "requiredBy": owner,
                            "file": manifest.file,
                            "optional": true,
                        }));
                    }
                }
                continue;
            }
            if dep.kind == Kind::Incompatible {
                if let Some((installed_version, file)) = present {
                    if range_matches(&installed_version, &dep.range) {
                        conflicts.push(json!({
                            "modId": owner,
                            "conflictsWith": dep.id,
                            "installedVersion": installed_version,
                            "versionRange": dep.range,
                            "file": manifest.file,
                            "otherFile": file,
                        }));
                    }
                }
                continue;
            }
            match present {
                None => missing.push(json!({
                    "modId": dep.id,
                    "versionRange": dep.range,
                    "requiredBy": owner,
                    "file": manifest.file,
                    "source": "manifest",
                })),
                Some((installed_version, _)) if !range_matches(&installed_version, &dep.range) => {
                    version_mismatches.push(json!({
                        "modId": dep.id,
                        "installedVersion": installed_version,
                        "versionRange": dep.range,
                        "requiredBy": owner,
                        "file": manifest.file,
                    }));
                }
                _ => {}
            }
        }
    }
    let mut installed_ids: Vec<String> = installed.keys()
        .filter(|id| id.as_str() != "minecraft") // the game itself, not a mod in the load set
        .cloned().collect();
    installed_ids.sort();
    let ok = missing.is_empty() && conflicts.is_empty()
        && version_mismatches.is_empty() && duplicates.is_empty();
    Ok(json!({
        "installedModIds": installed_ids,
        "installedMods": manifests.iter().filter(|m| !m.embedded).filter_map(|m| m.id.as_ref().map(|id| json!({
            "modId": id, "version": m.version, "file": m.file,
        }))).collect::<Vec<_>>(),
        "declared": declared,
        "missing": missing,
        "conflicts": conflicts,
        "duplicates": duplicates,
        "versionMismatches": version_mismatches,
        "ok": ok,
        "note": "Manifest-based audit of installed jars (including META-INF/neoforge.mods.toml). A missing id may be embedded in another jar; verify before removing a mod.",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_neoforge_required_optional_and_incompatible() {
        let text = r#"
[[mods]]
modId = "bits_n_bobs"
version = "2.3.5"
[[dependencies.bits_n_bobs]]
modId = "create"
type = "required"
versionRange = "[6.0.10,)"
[[dependencies.bits_n_bobs]]
modId = "create_connected"
type = "optional"
[[dependencies.bits_n_bobs]]
modId = "tfmg"
type = "incompatible"
versionRange = "(,1.2.2]"
"#;
        let (own, version, deps) = parse_toml(text);
        assert_eq!(own.as_deref(), Some("bits_n_bobs"));
        assert_eq!(version, "2.3.5");
        assert_eq!(deps.len(), 3);
        assert_eq!(deps[0].kind, Kind::Required);
        assert_eq!(deps[0].range, "[6.0.10,)");
        assert_eq!(deps[1].kind, Kind::Optional);
        assert_eq!(deps[2].kind, Kind::Incompatible);
    }

    #[test]
    fn parses_legacy_mandatory_flag() {
        let text = r#"
[[mods]]
modId = "maidaddition"
[[dependencies.maidaddition]]
modId = "touhou_little_maid"
mandatory = true
versionRange = "[1.3.8,)"
[[dependencies.maidaddition]]
modId = "ponder"
mandatory = false
"#;
        let (_, _, deps) = parse_toml(text);
        assert_eq!(deps[0].kind, Kind::Required);
        assert_eq!(deps[1].kind, Kind::Optional);
    }

    #[test]
    fn parses_fabric_depends_and_ignores_loader() {
        let text = r#"{"id":"waystonesable","version":"1.0","depends":{"minecraft":"1.20.1","fabricloader":">=0.15","waystones":"*"}}"#;
        let (own, version, deps) = parse_json_manifest(text);
        assert_eq!(own.as_deref(), Some("waystonesable"));
        assert_eq!(version, "1.0");
        // Loader libraries are skipped, but `minecraft` is kept so its range can be checked
        // against the instance's actual game version.
        assert_eq!(deps.len(), 2);
        assert_eq!(deps[0].id, "minecraft");
        assert_eq!(deps[0].range, "1.20.1");
        assert_eq!(deps[1].id, "waystones");
    }

    /// Optional live check: `CHALD_TEST_GAME_DIR=... cargo test --offline -- --nocapture`.
    #[test]
    fn live_instance_report() {
        let Ok(dir) = std::env::var("CHALD_TEST_GAME_DIR") else { return };
        let mc = std::env::var("CHALD_TEST_MC_VERSION").unwrap_or_else(|_| "1.21.1".to_string());
        let report = scan_with_version(Path::new(&dir), Some(&mc)).unwrap();
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
    }

    #[test]
    fn evaluates_maven_ranges() {
        assert!(range_matches("1.2.0", "(,1.2.2]"));
        assert!(!range_matches("1.2.3", "(,1.2.2]"));
        assert!(range_matches("1.3.0", "[1.3.0,1.4.0)"));
        assert!(!range_matches("1.2.0", "[1.3.0,1.4.0)"));
        assert!(!range_matches("1.4.0", "[1.3.0,1.4.0)"));
        assert!(range_matches("0.6.9", "[0.6.9,)"));
        assert!(!range_matches("0.6.8", "[0.6.9,)"));
        assert!(range_matches("1.21.1", "[1.21.1]"));
    }

    #[test]
    fn evaluates_plain_constraints_and_unresolved_versions() {
        // Exactly the strings NeoForge manifests use (rechiseledcreate, create, etc.).
        assert!(range_matches("1.1.26+b", ">=1.1.20 <1.2.0"));
        assert!(range_matches("1.2.6", ">=1.2.0"));
        assert!(range_matches("6.0.10", ">=6.0.4"));
        assert!(!range_matches("1.2.0", ">=1.2.1"));
        assert!(range_matches("${file.jarVersion}", "[1.21.1-93,)"));
        assert!(range_matches("", "[1.21.1-93,)"));
    }

    #[test]
    fn evaluates_minecraft_ranges_like_neoforge() {
        // The game accepted these two, so the audit must not disable their jars.
        assert!(game_version_matches("1.21.1", "[1.21]"));
        assert!(game_version_matches("1.21.1", "[1.21,1.21.1)"));
        assert!(game_version_matches("1.21.1", "[1.20,1.22)"));
        // This one really did stop the game from loading.
        assert!(!game_version_matches("1.21.1", "[1.20.6,1.20.6]"));
    }
}
