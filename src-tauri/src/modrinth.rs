use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use base64::Engine;
use futures_util::stream::{self, StreamExt};
use futures_util::pin_mut;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::curseforge;
use crate::download::{download_file, download_file_uncached, is_file_valid, repair_files_uncached_urls, DownloadSpec};
use crate::errors::{AppError, AppResult};
use crate::game;
use crate::instances;
use crate::net;
use crate::paths::{resolve_inside, safe_file_name};
use crate::settings::Settings;

const API: &str = "https://api.modrinth.com/v2";
const PAGE_SIZE: usize = 20;
const MAX_ICON_BYTES: u64 = 256 * 1024;
const MAX_BODY_CHARS: usize = 60_000;
const MAX_CHANGELOG_CHARS: usize = 6_000;
const MAX_VERSION_LIST: usize = 150;
const MAX_DEP_DEPTH: usize = 6;
const INDEX_FILE: &str = ".chald-modrinth.json";

#[derive(Debug, Clone, Deserialize)]
struct MrFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    size: Option<u64>,
    #[serde(default)]
    hashes: MrHashes,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct MrHashes {
    #[serde(default)]
    sha1: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Dependency {
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    version_id: Option<String>,
    #[serde(default)]
    dependency_type: String,
}

#[derive(Debug, Clone, Deserialize)]
struct MrVersion {
    id: String,
    project_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    version_number: Option<String>,
    #[serde(default)]
    version_type: String,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    files: Vec<MrFile>,
    #[serde(default)]
    dependencies: Vec<Dependency>,
    #[serde(default)]
    date_published: Option<String>,
    #[serde(default)]
    downloads: Option<u64>,
    #[serde(default)]
    changelog: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct MrProject {
    id: String,
    #[serde(default)]
    slug: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    project_type: String,
    #[serde(default)]
    downloads: Option<u64>,
    #[serde(default)]
    followers: Option<u64>,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    license: Option<License>,
    #[serde(default)]
    updated: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct License {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SearchResponse {
    #[serde(default)]
    hits: Vec<SearchHit>,
    #[serde(default)]
    total_hits: u64,
    #[serde(default)]
    offset: u64,
}

#[derive(Debug, Deserialize)]
struct SearchHit {
    project_id: String,
    #[serde(default)]
    slug: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    follows: u64,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    display_categories: Option<Vec<String>>,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    project_type: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HitOut {
    id: String,
    slug: String,
    title: String,
    description: String,
    author: String,
    downloads: u64,
    follows: u64,
    categories: Vec<String>,
    #[serde(rename = "type")]
    kind: String,
    icon_data_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchOut {
    hits: Vec<HitOut>,
    total: u64,
    offset: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectOut {
    id: String,
    slug: String,
    title: String,
    description: String,
    body: String,
    #[serde(rename = "type")]
    kind: String,
    downloads: u64,
    follows: u64,
    categories: Vec<String>,
    loaders: Vec<String>,
    game_versions: Vec<String>,
    license: Option<String>,
    updated: Option<String>,
    icon_data_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct VersionOut {
    id: String,
    name: String,
    version_number: String,
    #[serde(rename = "type")]
    kind: String,
    game_versions: Vec<String>,
    loaders: Vec<String>,
    published: String,
    downloads: u64,
    changelog: String,
    file_name: String,
    size: u64,
    required_deps: usize,
}

fn project_type(value: &str) -> String {
    match value {
        "mod" | "modpack" | "resourcepack" | "shader" | "datapack" => value.to_string(),
        _ => "mod".to_string(),
    }
}

pub fn loader_filter(loader: &str) -> Option<Vec<String>> {
    match loader {
        "vanilla" | "" => None,
        "quilt" => Some(vec!["quilt".to_string(), "fabric".to_string()]),
        // NeoForge is a Forge fork: most Forge jars load there. Without this alias a required
        // dependency published only for `forge` failed the whole modpack install.
        "neoforge" => Some(vec!["neoforge".to_string(), "forge".to_string()]),
        other => Some(vec![other.to_string()]),
    }
}

fn build_facets(query_type: &str, mc_version: Option<&str>, loader: Option<&str>) -> Vec<Vec<String>> {
    let mut facets = vec![vec![format!("project_type:{query_type}")]];
    if let Some(mc) = mc_version.filter(|value| !value.is_empty()) {
        facets.push(vec![format!("versions:{mc}")]);
    }
    if query_type == "mod" {
        if let Some(loader) = loader.filter(|value| !value.is_empty()) {
            let filter = loader_filter(loader).unwrap_or_default();
            if !filter.is_empty() {
                facets.push(filter.into_iter().map(|value| format!("categories:{value}")).collect());
            }
        }
    }
    facets
}

fn with_context(error: AppError, what: &str) -> AppError {
    AppError::new(error.code, format!("{what}: {}", error.message))
}

async fn api_project(project_id: &str) -> AppResult<MrProject> {
    net::fetch_json(&format!("{API}/project/{project_id}"), "Modrinth: проект")
        .await
        .map_err(|error| with_context(error, &format!("Не удалось получить проект {project_id}")))
}

async fn api_version(version_id: &str) -> AppResult<MrVersion> {
    net::fetch_json(&format!("{API}/version/{version_id}"), "Modrinth: версия")
        .await
        .map_err(|error| with_context(error, &format!("Не удалось получить версию {version_id}")))
}

/// Required Modrinth project ids declared by one installed version.
pub async fn required_dependencies(version_id: &str) -> AppResult<Vec<String>> {
    let version = api_version(version_id).await?;
    Ok(version
        .dependencies
        .into_iter()
        .filter(|dep| dep.dependency_type == "required")
        .filter_map(|dep| dep.project_id)
        .collect())
}

fn versions_url(project_id: &str, mc_version: Option<&str>, loaders: Option<&[String]>) -> String {
    let mut url = url::Url::parse(&format!("{API}/project/{project_id}/version"))
        .expect("static Modrinth url");
    let mc = mc_version.filter(|value| !value.is_empty());
    let loaders = loaders.filter(|value| !value.is_empty());
    if mc.is_some() || loaders.is_some() {
        let mut query = url.query_pairs_mut();
        if let Some(mc) = mc {
            query.append_pair("game_versions", &json!([mc]).to_string());
        }
        if let Some(loaders) = loaders {
            query.append_pair("loaders", &json!(loaders).to_string());
        }
    }
    url.to_string()
}

async fn api_versions(project_id: &str, mc_version: Option<&str>, loaders: Option<&[String]>) -> AppResult<Vec<MrVersion>> {
    let url = versions_url(project_id, mc_version, loaders);
    net::fetch_json(&url, "Modrinth: версии проекта")
        .await
        // Modrinth answers 400 for some filter combinations without telling which one failed.
        // Keeping the request in the message makes the failure diagnosable from the card alone.
        .map_err(|error| with_context(error, &format!("Не удалось получить версии проекта {project_id} (запрос: {url})")))
}

fn pick_version(list: &[MrVersion]) -> Option<&MrVersion> {
    list.iter()
        .find(|version| version.version_type == "release")
        .or_else(|| list.iter().find(|version| version.version_type == "beta"))
        .or_else(|| list.first())
}

/// A pinned version from the planner can be for another MC version or loader: Modrinth's
/// `/version` endpoint ignores `facets`, and a selection built from the first hit would
/// otherwise install a Fabric jar into a NeoForge instance. Never install a file that
/// cannot load in the target instance.
fn version_compatible(version: &MrVersion, target: &InstallTarget) -> bool {
    if target.kind != "mod" {
        return true;
    }
    if !target.mc_version.is_empty()
        && (version.game_versions.is_empty()
            || !version.game_versions.iter().any(|v| v == &target.mc_version))
    {
        return false;
    }
    if let Some(loaders) = loader_filter(&target.loader) {
        if !loaders.is_empty()
            && (version.loaders.is_empty()
                || !version.loaders.iter().any(|loader| loaders.contains(loader)))
        {
            return false;
        }
    }
    true
}

fn pick_version_compatible<'a>(list: &'a [MrVersion], target: &InstallTarget) -> Option<&'a MrVersion> {
    list.iter()
        .filter(|version| version_compatible(version, target))
        .find(|version| version.version_type == "release")
        .or_else(|| {
            list.iter()
                .filter(|version| version_compatible(version, target))
                .find(|version| version.version_type == "beta")
        })
        .or_else(|| list.iter().find(|version| version_compatible(version, target)))
}

/// Resolve a compatible file, with a readable error when a required dependency cannot
/// be satisfied for this Minecraft version / loader.
async fn resolve_version(
    target: &InstallTarget,
    project_id: &str,
    project_title: &str,
    parent_title: Option<&str>,
    requested: bool,
) -> AppResult<MrVersion> {
    let loaders = if target.kind == "mod" { loader_filter(&target.loader) } else { None };
    let filtered = api_versions(project_id, Some(&target.mc_version), loaders.as_deref()).await;
    let filtered_error = match filtered {
        Ok(list) => {
            if let Some(version) = pick_version_compatible(&list, target) {
                return Ok(version.clone());
            }
            None
        }
        Err(error) => Some(error),
    };
    // A filtered request can fail outright (Modrinth returns 400 for some loader/version
    // combinations) and some projects declare an incomplete version list. In both cases the
    // unfiltered endpoint still gives us the full list, which we then validate ourselves.
    let list = match api_versions(project_id, None, None).await {
        Ok(list) => list,
        Err(error) => {
            return Err(match filtered_error {
                Some(filtered) => AppError::new(
                    filtered.code,
                    format!("{}; повтор без фильтров: {}", filtered.message, error.message),
                ),
                None => error,
            });
        }
    };
    if let Some(version) = pick_version_compatible(&list, target) {
        return Ok(version.clone());
    }
    let what = if requested {
        format!("Для проекта {project_id} («{project_title}»)")
    } else if let Some(parent) = parent_title {
        format!("Для обязательной зависимости «{}» (нужна для «{}»)", project_title, parent)
    } else {
        format!("Для обязательной зависимости «{}» ({project_id})", project_title)
    };
    Err(AppError::new(
        "NO_COMPATIBLE_VERSION",
        format!(
            "Не удалось удовлетворить зависимости: {what} нет версии под Minecraft {}{}",
            target.mc_version,
            if loaders.is_some() { format!(" и {}", target.loader) } else { String::new() }
        ),
    ))
}

fn primary_file(version: &MrVersion) -> AppResult<&MrFile> {
    version
        .files
        .iter()
        .find(|file| file.primary)
        .or_else(|| version.files.first())
        .ok_or_else(|| AppError::new("MODRINTH_NO_FILE", "У этой версии нет файлов для скачивания"))
}

fn truncate_chars(value: &str, limit: usize) -> String {
    value.chars().take(limit).collect()
}

async fn icon_data(url: Option<&str>) -> Option<String> {
    let url = url?;
    if url.is_empty() {
        return None;
    }
    let (content_type, bytes) = net::get_bytes(url, "Иконка проекта", MAX_ICON_BYTES).await.ok()?;
    if bytes.len() < 16 {
        return None;
    }
    let mime = if ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&content_type.as_str()) {
        content_type
    } else if bytes[0] == 0x89 && bytes[1] == 0x50 {
        "image/png".to_string()
    } else if bytes[0] == 0xff && bytes[1] == 0xd8 {
        "image/jpeg".to_string()
    } else if bytes[0] == 0x47 && bytes[1] == 0x49 {
        "image/gif".to_string()
    } else if bytes[0] == 0x52 && bytes[1] == 0x49 && bytes.get(8) == Some(&0x57) {
        "image/webp".to_string()
    } else {
        return None;
    };
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

pub async fn search(input: &Value) -> AppResult<Value> {
    let query = input.get("query").and_then(Value::as_str).unwrap_or("");
    let kind = project_type(input.get("type").and_then(Value::as_str).unwrap_or("mod"));
    let mc_version = input.get("mcVersion").and_then(Value::as_str);
    let loader = input.get("loader").and_then(Value::as_str);
    let sort = match input.get("sort").and_then(Value::as_str).unwrap_or("relevance") {
        "downloads" | "follows" | "newest" | "updated" => {
            input.get("sort").and_then(Value::as_str).unwrap_or("relevance").to_string()
        }
        _ => "relevance".to_string(),
    };
    let offset = input.get("offset").and_then(Value::as_u64).unwrap_or(0).min(10_000);

    let mut url = url::Url::parse(&format!("{API}/search")).expect("static Modrinth url");
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("query", query);
        pairs.append_pair("facets", &json!(build_facets(&kind, mc_version, loader)).to_string());
        pairs.append_pair("index", &sort);
        pairs.append_pair("offset", &offset.to_string());
        pairs.append_pair("limit", &PAGE_SIZE.to_string());
    }
    let response: SearchResponse = net::fetch_json(url.as_str(), "Modrinth: поиск").await?;
    let SearchResponse { hits, total_hits, offset } = response;

    let mut icons: Vec<Option<String>> = vec![None; hits.len()];
    let urls: Vec<Option<String>> = hits.iter().map(|hit| hit.icon_url.clone()).collect();
    let futures = stream::iter(urls.into_iter().enumerate().map(|(index, url)| async move {
        (index, icon_data(url.as_deref()).await)
    }))
    .buffer_unordered(6);
    pin_mut!(futures);
    while let Some((index, icon)) = futures.next().await {
        icons[index] = icon;
    }

    let hits: Vec<HitOut> = hits
        .into_iter()
        .zip(icons)
        .map(|(hit, icon)| HitOut {
            id: hit.project_id,
            slug: hit.slug,
            title: hit.title,
            description: hit.description,
            author: hit.author,
            downloads: hit.downloads,
            follows: hit.follows,
            categories: hit.display_categories.unwrap_or(hit.categories),
            kind: project_type(&hit.project_type),
            icon_data_url: icon,
        })
        .collect();
    Ok(serde_json::to_value(SearchOut { hits, total: total_hits, offset })?)
}

pub async fn project(project_id: &str) -> AppResult<Value> {
    let project = api_project(project_id).await?;
    let icon = icon_data(project.icon_url.as_deref()).await;
    Ok(serde_json::to_value(ProjectOut {
        id: project.id,
        slug: project.slug,
        title: project.title,
        description: project.description,
        body: truncate_chars(project.body.as_deref().unwrap_or(""), MAX_BODY_CHARS),
        kind: project_type(&project.project_type),
        downloads: project.downloads.unwrap_or(0),
        follows: project.followers.unwrap_or(0),
        categories: project.categories,
        loaders: project.loaders,
        game_versions: project.game_versions,
        license: project.license.and_then(|license| license.name),
        updated: project.updated,
        icon_data_url: icon,
    })?)
}

pub async fn versions(project_id: &str, mc_version: Option<&str>, loader: Option<&str>) -> AppResult<Value> {
    let loaders = loader.and_then(loader_filter);
    let list = api_versions(project_id, mc_version, loaders.as_deref()).await?;
    let out: Vec<VersionOut> = list
        .into_iter()
        .take(MAX_VERSION_LIST)
        .map(|version| {
            let file = version.files.iter().find(|file| file.primary).or_else(|| version.files.first());
            VersionOut {
                id: version.id,
                name: version.name.unwrap_or_default(),
                version_number: version.version_number.unwrap_or_default(),
                kind: version.version_type,
                game_versions: version.game_versions,
                loaders: version.loaders,
                published: version.date_published.unwrap_or_default(),
                downloads: version.downloads.unwrap_or(0),
                changelog: truncate_chars(version.changelog.as_deref().unwrap_or(""), MAX_CHANGELOG_CHARS),
                file_name: file.map(|file| file.filename.clone()).unwrap_or_default(),
                size: file.and_then(|file| file.size).unwrap_or(0),
                required_deps: version
                    .dependencies
                    .iter()
                    .filter(|dep| dep.dependency_type == "required" && dep.project_id.is_some())
                    .count(),
            }
        })
        .collect();
    Ok(serde_json::to_value(out)?)
}

// ---------------------------------------------------------------- installed index

#[derive(Debug, Clone, Serialize, Deserialize)]
struct InstalledProject {
    file: String,
    #[serde(rename = "versionId", default)]
    version_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct InstalledIndex {
    #[serde(default)]
    projects: HashMap<String, InstalledProject>,
}

fn index_path(game_dir: &Path) -> PathBuf {
    game_dir.join(INDEX_FILE)
}

fn read_installed(game_dir: &Path) -> InstalledIndex {
    std::fs::read_to_string(index_path(game_dir))
        .ok()
        .and_then(|text| serde_json::from_str::<InstalledIndex>(&text).ok())
        .unwrap_or_default()
}

fn write_installed(game_dir: &Path, index: &InstalledIndex) -> AppResult<()> {
    let bytes = serde_json::to_vec_pretty(index)?;
    let path = index_path(game_dir);
    let temp = path.with_extension("json.tmp");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&temp, bytes)?;
    std::fs::rename(&temp, &path)?;
    Ok(())
}

fn content_dir_name(kind: &str) -> &'static str {
    match kind {
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        "datapack" => "datapacks",
        _ => "mods",
    }
}

fn exists(path: &Path) -> bool {
    std::fs::metadata(path).is_ok()
}

pub fn list_installed_projects(game_dir: &Path, kind: &str) -> Vec<String> {
    let dir = game_dir.join(content_dir_name(kind));
    let index = read_installed(game_dir);
    let mut out = Vec::new();
    for (project_id, info) in index.projects {
        if info.file.contains('/') || info.file.contains('\\') {
            continue;
        }
        if exists(&dir.join(&info.file)) || exists(&dir.join(format!("{}.disabled", info.file))) {
            out.push(project_id);
        }
    }
    out
}

pub async fn installed(data: &Path, settings: &Settings, id: &str, kind: &str) -> AppResult<Vec<String>> {
    let game_dir = instances::game_dir_of(data, settings, id)?;
    Ok(list_installed_projects(&game_dir, kind))
}

/// (project id, installed file, version id) for the AI agent's mod tools.
pub fn installed_info(game_dir: &Path) -> Vec<(String, String, String)> {
    read_installed(game_dir)
        .projects
        .into_iter()
        .map(|(project_id, info)| (project_id, info.file, info.version_id))
        .collect()
}

// ---------------------------------------------------------------- installing

#[derive(Clone)]
pub struct InstallTarget {
    pub game_dir: PathBuf,
    pub mc_version: String,
    pub loader: String,
    pub kind: String,
    pub world_name: Option<String>,
}

#[derive(Clone)]
struct PlanItem {
    project_id: String,
    title: String,
    version: MrVersion,
    file: MrFile,
    dest: PathBuf,
    #[allow(dead_code)]
    requested: bool,
}

fn target_dir(target: &InstallTarget) -> AppResult<PathBuf> {
    if target.kind == "datapack" {
        let world = target.world_name.as_deref().unwrap_or("").trim();
        if world.is_empty() || world.contains('/') || world.contains('\\') || world.contains("..") {
            return Err(AppError::new("MR_WORLD", "Выбери мир для установки датапака"));
        }
        return Ok(target.game_dir.join("saves").join(world).join("datapacks"));
    }
    Ok(target.game_dir.join(content_dir_name(&target.kind)))
}

async fn plan_install(
    target: &InstallTarget,
    project_id: &str,
    version_id: Option<&str>,
    extra_deps: &[(String, Option<String>)],
    include_requested: bool,
) -> AppResult<Vec<PlanItem>> {
    if target.kind == "mod" && target.loader == "vanilla" {
        return Err(AppError::new(
            "LOADER_REQUIRED",
            "Моды не работают в инстансе Vanilla. Создай инстанс с Fabric, Quilt, Forge или NeoForge.",
        ));
    }
    let ext = if target.kind == "mod" { ".jar" } else { ".zip" };
    let dir = target_dir(target)?;
    let installed = read_installed(&target.game_dir);

    let mut plan = Vec::new();
    let mut seen = HashSet::new();
    // (project id, pinned version, depth, title of the mod that requires this one)
    let mut queue: VecDeque<(String, Option<String>, usize, Option<String>)> = if include_requested {
        VecDeque::from([(project_id.to_string(), version_id.map(str::to_string), 0, None)])
    } else {
        VecDeque::new()
    };
    // The planner sends the dependencies of its pinned version too. Modrinth metadata is the
    // primary source, but this keeps them when the pinned file had to be replaced.
    for (dependency_id, dependency_version) in extra_deps {
        if dependency_id != project_id {
            queue.push_back((
                dependency_id.clone(),
                dependency_version.clone(),
                1,
                Some(project_id.to_string()),
            ));
        }
    }

    while let Some((current_id, pinned_version, depth, parent_title)) = queue.pop_front() {
        if !seen.insert(current_id.clone()) {
            continue;
        }
        let requested = include_requested && depth == 0;
        if let Some(have) = installed.projects.get(&current_id) {
            if exists(&dir.join(&have.file)) {
                if requested {
                    return Err(AppError::new(
                        "ALREADY_INSTALLED",
                        "Этот проект уже установлен в инстансе. Чтобы поставить другую версию, сначала удали старый файл.",
                    ));
                }
                continue;
            }
        }

        let project = api_project(&current_id).await?;
        let project_title = project.title.clone();
        let version = match pinned_version.as_deref() {
            Some(version_id) => {
                let pinned = api_version(version_id).await.ok();
                match pinned {
                    Some(version) if version.project_id == current_id && version_compatible(&version, target) => version,
                    // The planner's pinned version may belong to another MC version/loader.
                    _ => resolve_version(target, &current_id, &project_title, parent_title.as_deref(), requested).await?,
                }
            }
            None => resolve_version(target, &current_id, &project_title, parent_title.as_deref(), requested).await?,
        };
        let file = primary_file(&version)?.clone();
        let name = safe_file_name(&file.filename)?;
        if !name.to_lowercase().ends_with(ext) {
            return Err(AppError::new("CONTENT_TYPE", format!("Ожидался файл {ext}: {name}")));
        }
        plan.push(PlanItem {
            project_id: current_id.clone(),
            title: project_title.clone(),
            version: version.clone(),
            file,
            dest: resolve_inside(&dir, &[&name])?,
            requested,
        });

        if target.kind == "mod" && depth < MAX_DEP_DEPTH {
            for dependency in &version.dependencies {
                if dependency.dependency_type == "required" {
                    if let Some(dependency_project) = &dependency.project_id {
                        queue.push_back((
                            dependency_project.clone(),
                            dependency.version_id.clone(),
                            depth + 1,
                            Some(project_title.clone()),
                        ));
                    }
                }
            }
        }
    }
    Ok(plan)
}

async fn run_plan(
    game_dir: &Path,
    kind: &str,
    plan: &[PlanItem],
    report: &(dyn Fn(&str, f64) + Sync),
) -> AppResult<Vec<String>> {
    let mut index = read_installed(game_dir);
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for item in plan.iter().cloned() {
        if !seen.insert(item.dest.clone()) {
            continue; // two dependencies with the same file name: download it only once
        }
        let valid = is_file_valid(&item.dest, item.file.size, item.file.hashes.sha1.as_deref(), None);
        if !valid && exists(&item.dest) {
            return Err(AppError::new(
                "CONTENT_EXISTS",
                format!(
                    "Файл с таким именем уже есть и отличается: {}",
                    item.dest.file_name().unwrap_or_default().to_string_lossy()
                ),
            ));
        }
        index.projects.insert(
            item.project_id.clone(),
            InstalledProject {
                file: item.dest.file_name().unwrap_or_default().to_string_lossy().to_string(),
                version_id: item.version.id.clone(),
            },
        );
        names.push(item.dest.file_name().unwrap_or_default().to_string_lossy().to_string());
        items.push(item.clone());
    }

    let total = items.len().max(1);
    crate::download::expect_files(items.len() as u64, items.iter().map(|item| item.file.size.unwrap_or(0)).sum());
    let done = Arc::new(AtomicUsize::new(0));
    let kind = kind.to_string();
    let verify: Vec<DownloadSpec> = items.iter().map(|item| DownloadSpec {
        url: item.file.url.clone(),
        dest: item.dest.clone(),
        sha1: item.file.hashes.sha1.clone(),
        sha256: None,
        size: item.file.size,
        purpose: if kind == "mod" { "Мод Modrinth".to_string() } else { "Ресурспак Modrinth".to_string() },
    }).collect();
    crate::download::download_pool(items, |item| {
        let done = done.clone();
        let kind = kind.clone();
        async move {
            let spec = DownloadSpec {
                url: item.file.url.clone(),
                dest: item.dest.clone(),
                sha1: item.file.hashes.sha1.clone(),
                sha256: None,
                size: item.file.size,
                purpose: if kind == "mod" { "Мод Modrinth".to_string() } else { "Ресурспак Modrinth".to_string() },
            };
            download_file(&spec, |_| {}).await?;
            let current = done.fetch_add(1, Ordering::SeqCst) + 1;
            report(&format!("Скачиваю: {}", item.title), current as f64 / total as f64);
            Ok(())
        }
    })
    .await?;
    // Final sweep: check the files on disk again and re-download the ones that are incomplete.
    crate::download::repair_files(&verify).await?;
    write_installed(game_dir, &index)?;
    report("Готово", 1.0);
    Ok(names)
}

pub async fn install(
    data: &Path,
    settings: &Settings,
    app: &AppHandle,
    instance_id: &str,
    project_id: &str,
    kind: &str,
    version_id: Option<&str>,
    world_name: Option<&str>,
) -> AppResult<Vec<String>> {
    let meta = instances::read_meta_at(data, settings, instance_id)?;
    let game_dir = instances::game_dir_of(data, settings, instance_id)?;
    let target = InstallTarget {
        game_dir: game_dir.clone(),
        mc_version: meta.mc_version.clone(),
        loader: meta.loader.r#type.clone(),
        kind: kind.to_string(),
        world_name: world_name.map(str::to_string),
    };
    let op_id = format!("modrinth:{instance_id}:{project_id}");
    let progress = |label: &str, fraction: Option<f64>| {
        game::emit(
            app,
            "op:progress",
            json!({
                "opId": op_id,
                "kind": "install",
                "instanceId": instance_id,
                "label": label,
                "fraction": fraction,
                "status": "running",
                "message": null,
            }),
        );
    };
    progress("Ищу подходящую версию…", None);
    let plan = match plan_install(&target, project_id, version_id, &[], true).await {
        Ok(plan) => plan,
        Err(error) => {
            game::emit(
                app,
                "op:progress",
                json!({ "opId": format!("modrinth:{instance_id}:{project_id}"), "kind": "install", "instanceId": instance_id, "label": "Установка прервана", "fraction": null, "status": "cancelled", "message": null }),
            );
            return Err(error);
        }
    };
    let result = run_plan(&game_dir, kind, &plan, &|label, fraction| progress(label, Some(fraction))).await;
    match &result {
        Ok(_) => game::emit(
            app,
            "op:progress",
            json!({ "opId": format!("modrinth:{instance_id}:{project_id}"), "kind": "install", "instanceId": instance_id, "label": "Установлено", "fraction": 1.0, "status": "done", "message": null }),
        ),
        Err(error) => game::emit(
            app,
            "op:progress",
            json!({ "opId": format!("modrinth:{instance_id}:{project_id}"), "kind": "install", "instanceId": instance_id, "label": "Установка прервана", "fraction": null, "status": "cancelled", "message": error.message.clone() }),
        ),
    }
    result
}

/// One item of a server-built plan. The launcher sends the whole plan at once so every file is
/// downloaded by the shared thread pool instead of one blocking `install` call per mod.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInstallDependency {
    pub project_id: String,
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[allow(dead_code)] // validated by the planner; the installer only needs the source
    #[serde(default)]
    pub mod_id: Option<String>,
    #[allow(dead_code)]
    #[serde(default)]
    pub file_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInstallItem {
    pub project_id: String,
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub mod_id: Option<String>,
    #[serde(default)]
    pub file_id: Option<String>,
    /// Required dependencies already resolved by the planner. They are installed even when
    /// the pinned version has to be replaced by another compatible file on this instance.
    #[serde(default)]
    pub dependencies: Vec<PlanInstallDependency>,
}

impl PlanInstallItem {
    pub fn is_curseforge(&self) -> bool {
        self.source.as_deref() == Some("curseforge")
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInstallResult {
    pub project_id: String,
    pub files: Vec<String>,
    pub already_installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// How many requested mods are resolved and downloaded per wave. A wave still uses the shared
/// `downloadThreads` pool, but the plan never dumps all mods into the pool at once: the live card
/// fills up in portions of 16, and the bottom status bar shows one operation for the whole plan.
const PLAN_WAVE_SIZE: usize = 16;
/// Keep metadata lookups below the download pool's burst: a wave may contain 16 mods, but 8
/// concurrent version requests are enough and are less likely to be rejected by Modrinth.
const PLAN_META_CONCURRENCY: usize = 8;

/// Emits the single aggregate operation shown in the bottom status bar. `kind: "modpack"` makes it
/// behave exactly like a CurseForge/Modrinth pack installation (one label, one progress bar).
fn emit_plan_progress(app: &AppHandle, instance_id: &str, label: &str, fraction: Option<f64>, status: &str, message: Option<&str>) {
    game::emit(app, "op:progress", json!({
        "opId": format!("modpack:ai-plan:{instance_id}"),
        "kind": "modpack",
        "instanceId": instance_id,
        "label": label,
        "fraction": fraction,
        "status": status,
        "message": message,
    }));
}

/// Resolves a whole mod-plan in waves of 16, downloads every unique file of a wave through the
/// shared thread pool and writes the installed index once. Returns one result per requested project
/// so the live card can mark each item.
pub async fn install_plan(
    data: &Path,
    settings: &Settings,
    app: &AppHandle,
    instance_id: &str,
    items: Vec<PlanInstallItem>,
    cancel: &AtomicBool,
) -> AppResult<Vec<PlanInstallResult>> {
    let meta = instances::read_meta_at(data, settings, instance_id)?;
    let game_dir = instances::game_dir_of(data, settings, instance_id)?;
    let target = InstallTarget {
        game_dir: game_dir.clone(),
        mc_version: meta.mc_version.clone(),
        loader: meta.loader.r#type.clone(),
        kind: "mod".to_string(),
        world_name: None,
    };
    let mut installed = read_installed(&game_dir);
    let installed_snapshot = installed.clone();
    let mut results: Vec<PlanInstallResult> = items.iter().map(|item| PlanInstallResult {
        project_id: item.project_id.clone(),
        files: Vec::new(),
        already_installed: false,
        code: None,
        error: None,
    }).collect();

    let total_mods = items.len();
    let mut mods_done = 0usize;
    emit_plan_progress(app, instance_id,
        &format!("Установка сборки Чалди: 0/{total_mods}"), Some(0.0), "running", None);

    // Waves of at most 16 requested mods. `download_pool` still uses `downloadThreads` (16 by
    // default) inside a wave; the difference is that the card and the status bar advance in steps.
    for wave_start in (0..total_mods).step_by(PLAN_WAVE_SIZE) {
        if cancel.load(Ordering::Relaxed) {
            emit_plan_progress(app, instance_id, "Установка остановлена", None, "cancelled", None);
            return Err(AppError::new("AI_CANCELLED", "Подбор остановлен"));
        }
        let wave_end = (wave_start + PLAN_WAVE_SIZE).min(total_mods);
        // Modrinth items go through the shared metadata/download pool; CurseForge items are
        // installed from their pinned file id by the existing CF installer. Both are part of the
        // same wave, so the card still advances in portions of 16.
        let mut wave: Vec<(usize, String, Option<String>, Vec<(String, Option<String>)>)> = Vec::new();
        let mut cf_wave: Vec<(usize, i64, Option<i64>)> = Vec::new();
        for (offset, item) in items[wave_start..wave_end].iter().enumerate() {
            let i = wave_start + offset;
            if item.is_curseforge() {
                let mod_id = item.mod_id.as_deref().or(Some(item.project_id.as_str()))
                    .and_then(|value| value.trim().parse::<i64>().ok());
                match mod_id {
                    Some(mod_id) => {
                        let file_id = item.file_id.as_deref().or(item.version_id.as_deref())
                            .and_then(|value| value.trim().parse::<i64>().ok());
                        cf_wave.push((i, mod_id, file_id));
                    }
                    None => {
                        results[i].code = Some("BAD_ARGUMENT".to_string());
                        results[i].error = Some("Некорректный ID CurseForge в плане".to_string());
                    }
                }
            } else {
                wave.push((
                    i,
                    item.project_id.clone(),
                    item.version_id.clone(),
                    item.dependencies.iter()
                        .filter(|dep| !dep.source.as_deref().eq(&Some("curseforge")))
                        .map(|dep| (dep.project_id.clone(), dep.version_id.clone()))
                        .collect(),
                ));
            }
        }

        // Metadata lookups are cheap but numerous; resolve the wave concurrently. Owned tuples keep
        // the stream higher-ranked-lifetime friendly inside Tauri's command macro.
        let resolves = stream::iter(wave.into_iter().map(|(i, project_id, version_id, deps)| {
            let target = target.clone();
            let snapshot = installed_snapshot.clone();
            async move {
                // A mod that is already installed must still pull its dependencies: the previous
                // code skipped the whole plan here, which silently lost required libraries.
                let include_requested = !snapshot.projects.contains_key(&project_id);
                let result = plan_install(
                    &target,
                    &project_id,
                    version_id.as_deref(),
                    &deps,
                    include_requested,
                ).await;
                if !include_requested && result.as_ref().map(|p| p.is_empty()).unwrap_or(false) {
                    (i, None)
                } else {
                    (i, Some(result))
                }
            }
        }))
        .buffer_unordered(PLAN_META_CONCURRENCY);

        let mut resolved: HashMap<usize, AppResult<Vec<PlanItem>>> = HashMap::new();
        pin_mut!(resolves);
        while let Some((i, result)) = resolves.next().await {
            match result {
                Some(result) => { resolved.insert(i, result); }
                None => results[i].already_installed = true,
            }
        }

        // Merge this wave's plans, deduplicate files and remember which requested mod pulled each one.
        let mut downloads: Vec<(String, usize, PlanItem)> = Vec::new();
        let mut seen_dest: HashSet<PathBuf> = HashSet::new();
        for (i, result) in resolved.drain() {
            match result {
                Ok(plan) => {
                    for item in plan {
                        if cancel.load(Ordering::Relaxed) {
                            emit_plan_progress(app, instance_id, "Установка остановлена", None, "cancelled", None);
                            return Err(AppError::new("AI_CANCELLED", "Подбор остановлен"));
                        }
                        let file_name = item.dest.file_name().unwrap_or_default().to_string_lossy().into_owned();
                        if item.requested {
                            results[i].files.push(file_name.clone());
                        }
                        if !seen_dest.insert(item.dest.clone()) {
                            continue;
                        }
                        installed.projects.insert(item.project_id.clone(), InstalledProject {
                            file: file_name,
                            version_id: item.version.id.clone(),
                        });
                        downloads.push((items[i].project_id.clone(), i, item));
                    }
                }
                Err(error) => {
                    results[i].code = Some(error.code);
                    results[i].error = Some(error.message);
                }
            }
        }

        if !downloads.is_empty() {
            let total_files = downloads.len();
            let verify: Vec<DownloadSpec> = downloads.iter().map(|(_, _, item)| DownloadSpec {
                url: item.file.url.clone(),
                dest: item.dest.clone(),
                sha1: item.file.hashes.sha1.clone(),
                sha256: None,
                size: item.file.size,
                purpose: "Мод Modrinth".to_string(),
            }).collect();
            let done = Arc::new(AtomicUsize::new(0));
            let app_for_downloads = app.clone();
            let instance = instance_id.to_string();
            let total_mods = total_mods;
            let wave_len = wave_end - wave_start;
            let cancel = cancel;
            crate::download::download_pool(downloads, |(owner_id, _owner, item)| {
                let app = app_for_downloads.clone();
                let instance = instance.clone();
                let done = done.clone();
                let cancel = cancel;
                async move {
                    if cancel.load(Ordering::Relaxed) {
                        return Err(AppError::new("AI_CANCELLED", "Подбор остановлен"));
                    }
                    let spec = DownloadSpec {
                        url: item.file.url.clone(),
                        dest: item.dest.clone(),
                        sha1: item.file.hashes.sha1.clone(),
                        sha256: None,
                        size: item.file.size,
                        purpose: "Мод Modrinth".to_string(),
                    };
                    download_file(&spec, |_| {}).await?;
                    let current = done.fetch_add(1, Ordering::SeqCst) + 1;
                    // The aggregate bar advances smoothly inside the wave, mapped from downloaded
                    // files onto this wave's share of mods.
                    let in_wave = (wave_len * current / total_files.max(1)).min(wave_len);
                    let finished = mods_done + in_wave;
                    emit_plan_progress(&app, &instance,
                        &format!("Установка сборки Чалди: {finished}/{total_mods}"),
                        Some(finished as f64 / total_mods.max(1) as f64),
                        "running", Some(&item.title));
                    game::emit(&app, "op:progress", json!({
                        "opId": format!("modrinth:{instance}:{owner_id}"),
                        "kind": "install",
                        "instanceId": instance,
                        "label": format!("Скачиваю: {}", item.title),
                        "fraction": current as f64 / total_files as f64,
                        "status": "running",
                        "message": Value::Null,
                    }));
                    Ok(())
                }
            })
            .await
            .map_err(|e| {
                emit_plan_progress(app, instance_id, "Ошибка установки сборки Чалди", None,
                    "error", Some(&e.message));
                e
            })?;
            crate::download::repair_files(&verify).await.map_err(|e| {
                emit_plan_progress(app, instance_id, "Ошибка проверки файлов сборки", None,
                    "error", Some(&e.message));
                e
            })?;
        }

        // CurseForge items of this wave. `install_file` reports to the same tracker as Modrinth
        // downloads, so the bottom bar's «Подробнее» shows files from both sources.
        let mut cf_done = 0usize;
        if !cf_wave.is_empty() {
            let cf_results = stream::iter(cf_wave.into_iter().map(|(i, mod_id, file_id)| {
                let data = data.to_path_buf();
                let settings = settings.clone();
                let app = app.clone();
                let instance = instance_id.to_string();
                async move {
                    if cancel.load(Ordering::Relaxed) {
                        return (i, Err(AppError::new("AI_CANCELLED", "Подбор остановлен")));
                    }
                    let result = curseforge::install_file(
                        &data, &settings, &app, &instance, mod_id, "mod", file_id, None,
                    ).await;
                    (i, result)
                }
            }))
            .buffer_unordered(4)
            .collect::<Vec<_>>()
            .await;
            for (i, result) in cf_results {
                cf_done += 1;
                let (label, status, message) = match result {
                    Ok(name) => {
                        results[i].files.push(name);
                        ("Установлено", "done", None)
                    }
                    Err(error) => {
                        results[i].code = Some(error.code);
                        results[i].error = Some(error.message.clone());
                        ("Установка прервана", "cancelled", Some(error.message))
                    }
                };
                // The card listens for `modrinth:` ids; mirror CF results under that prefix too.
                game::emit(app, "op:progress", json!({
                    "opId": format!("modrinth:{instance_id}:{}", results[i].project_id),
                    "kind": "install",
                    "instanceId": instance_id,
                    "label": label,
                    "fraction": if status == "done" { json!(1.0) } else { Value::Null },
                    "status": status,
                    "message": message,
                }));
                let finished = mods_done + cf_done;
                emit_plan_progress(app, instance_id,
                    &format!("Установка сборки Чалди: {finished}/{total_mods}"),
                    Some(finished as f64 / total_mods.max(1) as f64),
                    "running", Some(&results[i].project_id));
            }
        }

        // Mark only the mods of this wave as installed, so the card fills up in portions of 16.
        for i in wave_start..wave_end {
            let (label, status, message) = if let Some(error) = &results[i].error {
                ("Установка прервана", "cancelled", Some(error.clone()))
            } else if results[i].already_installed {
                ("Уже установлено", "done", None)
            } else {
                ("Установлено", "done", None)
            };
            game::emit(app, "op:progress", json!({
                "opId": format!("modrinth:{instance_id}:{}", results[i].project_id),
                "kind": "install",
                "instanceId": instance_id,
                "label": label,
                "fraction": if status == "done" { json!(1.0) } else { Value::Null },
                "status": status,
                "message": message,
            }));
        }
        mods_done = wave_end;
        emit_plan_progress(app, instance_id,
            &format!("Установка сборки Чалди: {mods_done}/{total_mods}"),
            Some(mods_done as f64 / total_mods.max(1) as f64), "running", None);
    }

    write_installed(&game_dir, &installed)?;
    emit_plan_progress(app, instance_id,
        &format!("Сборка Чалди установлена: {total_mods}"), Some(1.0), "done", None);
    Ok(results)
}

pub fn open_page(kind: &str, slug: &str) -> AppResult<()> {
    if !slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') || slug.is_empty() || slug.len() > 64 {
        return Err(AppError::new("BAD_ARGUMENT", "Некорректная ссылка на проект"));
    }
    let segment = match kind {
        "modpack" => "modpack",
        "resourcepack" => "resourcepack",
        "shader" => "shader",
        "datapack" => "datapack",
        _ => "mod",
    };
    open::that(format!("https://modrinth.com/{segment}/{slug}"))
        .map_err(|e| AppError::new("OPEN_FAILED", e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn facets_and_filters() {
        assert_eq!(loader_filter("quilt"), Some(vec!["quilt".to_string(), "fabric".to_string()]));
        assert_eq!(loader_filter("neoforge"), Some(vec!["neoforge".to_string(), "forge".to_string()]));
        assert_eq!(loader_filter("fabric"), Some(vec!["fabric".to_string()]));
        assert_eq!(loader_filter("vanilla"), None);
        let facets = build_facets("mod", Some("1.20.1"), Some("fabric"));
        assert_eq!(facets.len(), 3);
        assert_eq!(facets[2], vec!["categories:fabric".to_string()]);
    }

    #[test]
    fn version_urls_for_filtered_and_unfiltered_retry() {
        let loaders = vec!["neoforge".to_string(), "forge".to_string()];
        let filtered = versions_url("abc", Some("1.21.1"), Some(&loaders));
        assert!(filtered.contains("game_versions="));
        assert!(filtered.contains("loaders="));
        assert_eq!(versions_url("abc", None, None), format!("{API}/project/abc/version"));
    }

    #[test]
    fn version_selection() {
        let list = vec![
            MrVersion { id: "a".into(), project_id: "p".into(), name: None, version_number: None, version_type: "alpha".into(), game_versions: vec![], loaders: vec![], files: vec![], dependencies: vec![], date_published: None, downloads: None, changelog: None },
            MrVersion { id: "b".into(), project_id: "p".into(), name: None, version_number: None, version_type: "release".into(), game_versions: vec![], loaders: vec![], files: vec![], dependencies: vec![], date_published: None, downloads: None, changelog: None },
        ];
        assert_eq!(pick_version(&list).map(|v| v.id.as_str()), Some("b"));
    }

    #[test]
    fn version_must_match_instance() {
        let target = InstallTarget {
            game_dir: PathBuf::from("."),
            mc_version: "1.21.1".into(),
            loader: "neoforge".into(),
            kind: "mod".into(),
            world_name: None,
        };
        let fabric = MrVersion {
            id: "fabric".into(), project_id: "p".into(), name: None, version_number: None,
            version_type: "release".into(), game_versions: vec!["1.20.1".into()],
            loaders: vec!["fabric".into()], files: vec![], dependencies: vec![],
            date_published: None, downloads: None, changelog: None,
        };
        let neoforge = MrVersion {
            id: "neoforge".into(), project_id: "p".into(), name: None, version_number: None,
            version_type: "beta".into(), game_versions: vec!["1.21.1".into()],
            loaders: vec!["neoforge".into()], files: vec![], dependencies: vec![],
            date_published: None, downloads: None, changelog: None,
        };
        let unknown = MrVersion {
            id: "unknown".into(), project_id: "p".into(), name: None, version_number: None,
            version_type: "release".into(), game_versions: vec![], loaders: vec![],
            files: vec![], dependencies: vec![], date_published: None, downloads: None, changelog: None,
        };
        assert!(!version_compatible(&fabric, &target));
        assert!(!version_compatible(&unknown, &target));
        assert!(version_compatible(&neoforge, &target));
        assert_eq!(
            pick_version_compatible(&[fabric, neoforge], &target).map(|v| v.id.as_str()),
            Some("neoforge"),
        );
    }

    #[test]
    fn plan_item_accepts_camel_case_dependencies() {
        let item: PlanInstallItem = serde_json::from_value(json!({
            "projectId": "p",
            "versionId": "v",
            "dependencies": [{ "projectId": "d", "versionId": "dv" }]
        })).unwrap();
        assert_eq!(item.project_id, "p");
        assert_eq!(item.version_id.as_deref(), Some("v"));
        assert_eq!(item.dependencies[0].project_id, "d");
        assert_eq!(item.dependencies[0].version_id.as_deref(), Some("dv"));
    }

    #[test]
    fn content_dirs() {
        assert_eq!(content_dir_name("mod"), "mods");
        assert_eq!(content_dir_name("resourcepack"), "resourcepacks");
        assert_eq!(content_dir_name("shader"), "shaderpacks");
        assert_eq!(content_dir_name("datapack"), "datapacks");
    }

    #[test]
    fn inspects_local_mrpack() {
        use std::io::Write;

        let mut buf = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let opts = zip::write::FileOptions::<()>::default();
            let index = json!({
                "formatVersion": 1,
                "game": "minecraft",
                "name": "Тестовая сборка",
                "summary": "  Описание   сборки  ",
                "files": [
                    {
                        "path": "mods/a.jar",
                        "hashes": { "sha1": "0123456789abcdef0123456789abcdef01234567" },
                        "downloads": ["https://cdn.modrinth.com/a.jar"],
                        "fileSize": 12
                    },
                    {
                        "path": "mods/server.jar",
                        "hashes": { "sha1": "0123456789abcdef0123456789abcdef01234567" },
                        "env": { "client": "unsupported" },
                        "downloads": ["https://cdn.modrinth.com/server.jar"]
                    }
                ],
                "dependencies": { "minecraft": "1.20.1", "fabric-loader": "0.15.0" }
            });
            zip.start_file("modrinth.index.json", opts).unwrap();
            zip.write_all(index.to_string().as_bytes()).unwrap();
            zip.start_file("overrides/options.txt", opts).unwrap();
            zip.write_all(b"a=1\n").unwrap();
            zip.finish().unwrap();
        }
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("pack.mrpack");
        std::fs::write(&file, buf).unwrap();

        let summary = inspect_local_pack(&file).unwrap();
        assert_eq!(summary.name, "Тестовая сборка");
        assert_eq!(summary.description, "Описание сборки");
        assert_eq!(summary.mc_version, "1.20.1");
        assert_eq!(summary.loader.r#type, "fabric");
        assert_eq!(summary.loader.version.as_deref(), Some("0.15.0"));
        assert_eq!(summary.downloads, 1);
        assert_eq!(summary.override_files, 1);
    }
}

// ---------------------------------------------------------------- modrinth modpacks (.mrpack)

use zip::ZipArchive;

use crate::state::AppState;

const MAX_INDEX_BYTES: u64 = 8 * 1024 * 1024;
const MAX_OVERRIDE_ENTRY: u64 = 256 * 1024 * 1024;
const MAX_OVERRIDE_TOTAL: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
struct MrpackFileEnv {
    #[serde(default)]
    client: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct MrpackFileHashes {
    sha1: String,
}

#[derive(Debug, Clone, Deserialize)]
struct MrpackFile {
    path: String,
    hashes: MrpackFileHashes,
    #[serde(default)]
    env: Option<MrpackFileEnv>,
    downloads: Vec<String>,
    #[serde(default, rename = "fileSize")]
    file_size: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
struct MrpackIndex {
    #[serde(rename = "formatVersion")]
    format_version: u32,
    game: String,
    #[allow(dead_code)]
    #[serde(default, rename = "versionId")]
    version_id: String,
    name: String,
    #[allow(dead_code)]
    #[serde(default)]
    summary: Option<String>,
    files: Vec<MrpackFile>,
    dependencies: HashMap<String, String>,
}

#[derive(Debug, Clone)]
struct PackPlanFile {
    rel: String,
    sha1: String,
    size: Option<u64>,
    urls: Vec<String>,
}

#[derive(Debug, Clone)]
struct PackPlan {
    name: String,
    mc_version: String,
    loader_type: String,
    loader_version: Option<String>,
    files: Vec<PackPlanFile>,
}

fn safe_pack_path(raw: &str) -> AppResult<String> {
    if raw.is_empty() || raw.contains('\0') || raw.contains('\\') || raw.starts_with('/') || (raw.len() >= 2 && raw.as_bytes()[1] == b':') {
        return Err(AppError::new("PACK_PATH", &format!("Недопустимый путь в сборке: {}", &raw.chars().take(80).collect::<String>())));
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in raw.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err(AppError::new("PACK_PATH", &format!("Недопустимый путь в сборке: {}", &raw.chars().take(80).collect::<String>())));
        }
        parts.push(part);
    }
    if parts.is_empty() || raw.ends_with('/') {
        return Err(AppError::new("PACK_PATH", &format!("Недопустимый путь в сборке: {}", &raw.chars().take(80).collect::<String>())));
    }
    Ok(parts.join("/"))
}

fn read_mrpack_index(pack_file: &Path) -> AppResult<MrpackIndex> {
    let f = std::fs::File::open(pack_file).map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut zip = ZipArchive::new(f).map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut entry = zip.by_name("modrinth.index.json").map_err(|_| AppError::new("PACK_INVALID", "В сборке нет modrinth.index.json"))?;
    if entry.size() > MAX_INDEX_BYTES {
        return Err(AppError::new("PACK_INVALID", "В сборке нет modrinth.index.json"));
    }
    let mut buf = String::new();
    std::io::Read::read_to_string(&mut entry, &mut buf).map_err(|_| AppError::new("PACK_INVALID", "modrinth.index.json не читается"))?;
    let index: MrpackIndex = serde_json::from_str(&buf).map_err(|e| AppError::new("PACK_INVALID", &format!("Неверный формат сборки: {e}")))?;
    if index.format_version != 1 || index.game != "minecraft" {
        return Err(AppError::new("PACK_INVALID", "Неверный формат сборки"));
    }
    Ok(index)
}

fn plan_pack(index: &MrpackIndex) -> AppResult<PackPlan> {
    let mc_version = index.dependencies.get("minecraft").cloned().ok_or_else(|| AppError::new("PACK_INVALID", "В сборке не указана версия Minecraft"))?;
    if !mc_version.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-')) || mc_version.len() > 40 {
        return Err(AppError::new("PACK_INVALID", "В сборке не указана версия Minecraft"));
    }
    let loader_keys = [
        ("neoforge", "neoforge"),
        ("forge", "forge"),
        ("fabric-loader", "fabric"),
        ("quilt-loader", "quilt"),
    ];
    let mut found: Vec<(&str, &str, String)> = Vec::new();
    for (key, loader_type) in loader_keys {
        if let Some(version) = index.dependencies.get(key) {
            found.push((key, loader_type, version.chars().take(64).collect()));
        }
    }
    if found.len() > 1 {
        return Err(AppError::new("PACK_INVALID", "В сборке указано несколько загрузчиков"));
    }
    let (loader_type, loader_version) = if let Some((_, t, v)) = found.first() {
        (t.to_string(), Some(v.clone()))
    } else {
        ("vanilla".to_string(), None)
    };
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for file in &index.files {
        if file.env.as_ref().and_then(|env| env.client.as_deref()) == Some("unsupported") {
            continue;
        }
        let rel = safe_pack_path(&file.path)?;
        if !seen.insert(rel.clone()) {
            return Err(AppError::new("PACK_INVALID", &format!("Файл указан дважды: {rel}")));
        }
        if file.hashes.sha1.len() != 40 || !file.hashes.sha1.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(AppError::new("PACK_INVALID", "Некорректный хеш файла в сборке"));
        }
        if file.downloads.is_empty() {
            return Err(AppError::new("PACK_INVALID", "У файла сборки нет ссылок для скачивания"));
        }
        files.push(PackPlanFile {
            rel,
            sha1: file.hashes.sha1.to_ascii_lowercase(),
            size: file.file_size,
            urls: file.downloads.clone(),
        });
    }
    Ok(PackPlan {
        name: if index.name.trim().is_empty() { "Modrinth Pack".to_string() } else { index.name.trim().chars().take(48).collect() },
        mc_version,
        loader_type,
        loader_version,
        files,
    })
}

fn extract_pack_overrides(pack_file: &Path, game_dir: &Path, cancel: &AtomicBool) -> AppResult<u32> {
    let f = std::fs::File::open(pack_file).map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut zip = ZipArchive::new(f).map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut total: u64 = 0;
    let mut count: u32 = 0;
    for prefix in ["overrides/", "client-overrides/"] {
        for i in 0..zip.len() {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::new("CANCELLED", "Установка отменена"));
            }
            let mut entry = zip.by_index(i).map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().replace('\\', "/");
            if !name.starts_with(prefix) {
                continue;
            }
            let rel = safe_pack_path(name.strip_prefix(prefix).unwrap_or(""))?;
            if entry.size() > MAX_OVERRIDE_ENTRY {
                return Err(AppError::new("PACK_TOO_BIG", &format!("Файл слишком большой: {rel}")));
            }
            total = total.saturating_add(entry.size());
            if total > MAX_OVERRIDE_TOTAL {
                return Err(AppError::new("PACK_TOO_BIG", "Сборка распаковывается в слишком большой объём"));
            }
            let parts: Vec<&str> = rel.split('/').collect();
            let refs: Vec<&str> = parts.iter().map(|s| *s).collect();
            let dest = resolve_inside(game_dir, &refs)?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = std::fs::File::create(&dest)?;
            std::io::copy(&mut entry, &mut out)?;
            count += 1;
        }
    }
    Ok(count)
}

fn emit_pack_progress(app: &AppHandle, project_id: &str, instance_id: Option<&str>, label: &str, fraction: Option<f64>, status: &str, message: Option<String>) {
    game::emit(
        app,
        "op:progress",
        json!({
            "opId": format!("modpack:{project_id}"),
            "kind": "modpack",
            "instanceId": instance_id,
            "label": label,
            "fraction": fraction,
            "status": status,
            "message": message,
        }),
    );
}

/// Counts the files shipped inside `overrides/` and `client-overrides/` of a local .mrpack.
fn count_pack_overrides(pack_file: &Path) -> AppResult<(usize, u64)> {
    let f = std::fs::File::open(pack_file)
        .map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut zip = ZipArchive::new(f)
        .map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
    let mut count = 0usize;
    let mut total = 0u64;
    for prefix in ["overrides/", "client-overrides/"] {
        for i in 0..zip.len() {
            let entry = zip
                .by_index(i)
                .map_err(|_| AppError::new("PACK_INVALID", "Файл сборки повреждён"))?;
            if entry.is_dir() || !entry.name().replace('\\', "/").starts_with(prefix) {
                continue;
            }
            total = total.saturating_add(entry.size());
            count += 1;
        }
    }
    Ok((count, total))
}

/// Validates a local .mrpack and returns the same summary shape as `.chaldlauncher` packs.
pub fn inspect_local_pack(file: &Path) -> AppResult<crate::chaldpack::PackSummary> {
    let index = read_mrpack_index(file)?;
    let plan = plan_pack(&index)?;
    let (overrides, bytes) = count_pack_overrides(file)?;
    let clean = |text: &str, max: usize| -> String {
        text.chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(max)
            .collect()
    };
    Ok(crate::chaldpack::PackSummary {
        name: plan.name,
        description: clean(index.summary.as_deref().unwrap_or(""), 120),
        mc_version: plan.mc_version,
        loader: crate::chaldpack::PackLoader {
            r#type: plan.loader_type,
            version: plan.loader_version,
        },
        downloads: plan.files.len(),
        override_files: overrides,
        override_bytes: bytes,
    })
}

/// Installs an already parsed pack plan. Shared by remote and local `.mrpack` installs.
/// `op_key` becomes the `modpack:<key>` progress id.
#[allow(clippy::too_many_arguments)]
async fn apply_pack_plan(
    app: &AppHandle,
    state: &AppState,
    op_key: &str,
    plan: &PackPlan,
    pack_file: &Path,
    description: String,
    cover_seed: &str,
    cancel: Arc<AtomicBool>,
    on_instance_ready: Option<crate::instances::InstanceReadyHook>,
    instance_id_out: &mut Option<String>,
) -> AppResult<String> {
    crate::download::expect_files(plan.files.len() as u64, plan.files.iter().map(|f| f.size.unwrap_or(0)).sum());
    let hash = cover_seed.chars().fold(0u32, |acc, c| (acc + c as u32) % 8);
    let settings = state.settings.get()?;
    let running: std::collections::HashSet<String> = state.games.running_ids().into_iter().collect();
    let input = json!({
        "name": plan.name,
        "description": description,
        "mcVersion": plan.mc_version,
        "loader": { "type": plan.loader_type, "version": plan.loader_version },
        "kind": "custom",
        "coverColor": hash,
        "settings": {
            "javaPath": "", "memoryMinMb": null, "memoryMaxMb": null,
            "jvmArgs": "", "width": null, "height": null, "fullscreen": null
        }
    });
    let created = instances::create(&state.data_dir, &settings, &running, &input)?;
    let instance_id = created.meta.id.clone();
    // Report the id immediately so the caller can remove a half-installed instance on failure.
    *instance_id_out = Some(instance_id.clone());
    let game_dir = instances::game_dir_of(&state.data_dir, &settings, &created.meta.id)?;
    std::fs::create_dir_all(&game_dir).map_err(|e| {
        AppError::new("IO", format!("Не удалось подготовить папку игры: {e}"))
    })?;
    if let Some(hook) = &on_instance_ready {
        hook(instance_id.clone());
    }

    let total = plan.files.len().max(1);
    let done = Arc::new(AtomicUsize::new(0));
    let instance_ref = Some(instance_id.as_str());
    let pool_cancel = cancel.clone();
    let pool_game_dir = game_dir.clone();
    crate::download::download_pool(plan.files.clone(), |item| {
        let done = done.clone();
        let cancel = pool_cancel.clone();
        let game_dir = pool_game_dir.clone();
        async move {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::new("CANCELLED", "Установка отменена"));
            }
            let parts: Vec<&str> = item.rel.split('/').collect();
            let refs: Vec<&str> = parts.iter().map(|s| *s).collect();
            let dest = resolve_inside(&game_dir, &refs)?;
            let mut last_err: Option<AppError> = None;
            let mut ok = false;
            for url in &item.urls {
                let spec = DownloadSpec {
                    url: url.clone(),
                    dest: dest.clone(),
                    sha1: Some(item.sha1.clone()),
                    sha256: None,
                    size: item.size,
                    purpose: "Файл сборки".to_string(),
                };
                match download_file_uncached(&spec, |_| {}).await {
                    Ok(()) => { ok = true; break; }
                    Err(e) => {
                        if cancel.load(Ordering::SeqCst) {
                            return Err(AppError::new("CANCELLED", "Установка отменена"));
                        }
                        last_err = Some(e);
                    }
                }
            }
            if !ok {
                return Err(last_err.unwrap_or_else(|| AppError::new("DOWNLOAD_FAILED", "Не удалось скачать файл сборки")));
            }
            let current = done.fetch_add(1, Ordering::SeqCst) + 1;
            emit_pack_progress(
                app,
                op_key,
                instance_ref,
                &format!("Файлы сборки: {current} из {total}"),
                Some(0.9 * (current as f64 / total as f64)),
                "running",
                None,
            );
            Ok(())
        }
    })
    .await?;

    emit_pack_progress(app, op_key, Some(&instance_id), "Копирую настройки сборки…", Some(0.95), "running", None);
    extract_pack_overrides(pack_file, &game_dir, cancel.as_ref())?;
    // Overrides are extracted after the downloads and may overwrite a mod with an incomplete
    // copy. Re-check every pack file with its checksum and fetch the broken ones again.
    emit_pack_progress(app, op_key, Some(&instance_id), "Проверяю файлы сборки…", Some(0.96), "running", None);
    // Keep every mirror: the first URL may be dead while the second one served the file during the
    // initial download. Limiting the repair to `urls.first()` used to fail the whole install.
    let mut repair_items = Vec::with_capacity(plan.files.len());
    for item in &plan.files {
        let parts: Vec<&str> = item.rel.split('/').collect();
        let refs: Vec<&str> = parts.iter().map(|s| *s).collect();
        repair_items.push((
            item.urls.clone(),
            DownloadSpec {
                url: item.urls.first().cloned().unwrap_or_default(),
                dest: resolve_inside(&game_dir, &refs)?,
                sha1: Some(item.sha1.clone()),
                sha256: None,
                size: item.size,
                purpose: "Файл сборки".to_string(),
            },
        ));
    }
    repair_files_uncached_urls(repair_items).await?;
    crate::download::verify_mods_dir_async(&game_dir).await?;

    emit_pack_progress(
        app,
        op_key,
        Some(&instance_id),
        &format!("Сборка «{}» добавлена. Minecraft устанавливается отдельно…", plan.name),
        Some(1.0),
        "done",
        None,
    );
    Ok(instance_id)
}

pub async fn install_pack(
    app: &AppHandle,
    state: &AppState,
    project_id: &str,
    version_id: Option<&str>,
    cancel: Arc<AtomicBool>,
    on_instance_ready: Option<crate::instances::InstanceReadyHook>,
) -> AppResult<Option<String>> {
    emit_pack_progress(app, project_id, None, "Загружаю сведения о сборке…", None, "running", None);
    let mut instance_id: Option<String> = None;
    let mut title = "Сборка".to_string();

    let result: AppResult<String> = crate::download::with_tracker(app, &format!("modpack:{project_id}"), "modpack", None, async {
        let project = api_project(project_id).await?;
        title = project.title.clone();
        let version = match version_id {
            Some(id) => {
                let v = api_version(id).await?;
                if v.project_id != project_id {
                    return Err(AppError::new("MODRINTH_FORMAT", "Эта версия относится к другому проекту"));
                }
                v
            }
            None => {
                let list = api_versions(project_id, None, None).await?;
                pick_version(&list).cloned().ok_or_else(|| AppError::new("NO_COMPATIBLE_VERSION", "У сборки нет доступных версий"))?
            }
        };
        let file = primary_file(&version)?;
        if !file.filename.to_lowercase().ends_with(".mrpack") {
            return Err(AppError::new("PACK_INVALID", "Это не файл сборки Modrinth (.mrpack)"));
        }

        let cache_dir = state.data_dir.join("cache").join("modpacks");
        std::fs::create_dir_all(&cache_dir)?;
        let pack_name = safe_file_name(&format!("{}-{}.mrpack", project.id, version.id))?;
        let pack_file = cache_dir.join(pack_name);
        emit_pack_progress(app, project_id, None, &format!("Скачиваю сборку «{title}»…"), None, "running", None);
        let spec = DownloadSpec {
            url: file.url.clone(),
            dest: pack_file.clone(),
            sha1: file.hashes.sha1.clone(),
            sha256: None,
            size: file.size,
            purpose: "Сборка Modrinth".to_string(),
        };
        download_file_uncached(&spec, |_| {}).await?;

        let index = read_mrpack_index(&pack_file)?;
        let plan = plan_pack(&index)?;
        title = plan.name.clone();
        let description = project.description.chars().take(120).collect::<String>();
        apply_pack_plan(
            app,
            state,
            project_id,
            &plan,
            &pack_file,
            description,
            project_id,
            cancel.clone(),
            on_instance_ready,
            &mut instance_id,
        )
        .await
    }).await;

    match result {
        Ok(id) => Ok(Some(id)),
        Err(error) => {
            // Keep the partially installed instance. Deleting it here used to throw away every
            // file that had already been downloaded because of one bad mirror or checksum.
            let _ = instance_id.take();
            let cancelled = cancel.load(Ordering::SeqCst) || error.code == "CANCELLED";
            if cancelled {
                emit_pack_progress(app, project_id, None, "Установка сборки отменена", None, "cancelled", None);
                Ok(None)
            } else {
                emit_pack_progress(
                    app,
                    project_id,
                    None,
                    &format!("Не удалось установить «{title}». Файлы сохранены — можно повторить установку или нажать «Починить сборку»"),
                    None,
                    "error",
                    Some(error.message.clone()),
                );
                Err(error)
            }
        }
    }
}

/// Installs a local `.mrpack` picked by the user as a new instance.
/// Progress is emitted under `modpack:mrpack:<token>`, so it shows up in «Подробнее».
pub async fn install_local_pack(
    app: &AppHandle,
    state: &AppState,
    token: &str,
    file: &Path,
    cancel: Arc<AtomicBool>,
    on_instance_ready: Option<crate::instances::InstanceReadyHook>,
) -> AppResult<Option<String>> {
    let op_key = format!("mrpack:{token}");
    let summary = inspect_local_pack(file)?;
    emit_pack_progress(app, &op_key, None, &format!("Импорт сборки «{}»…", summary.name), None, "running", None);
    let mut title = summary.name.clone();
    let mut instance_id: Option<String> = None;

    let result: AppResult<String> = crate::download::with_tracker(app, &format!("modpack:{op_key}"), "modpack", None, async {
        let index = read_mrpack_index(file)?;
        let plan = plan_pack(&index)?;
        title = plan.name.clone();
        apply_pack_plan(
            app,
            state,
            &op_key,
            &plan,
            file,
            summary.description.clone(),
            &summary.name,
            cancel.clone(),
            on_instance_ready,
            &mut instance_id,
        )
        .await
    })
    .await;

    match result {
        Ok(id) => Ok(Some(id)),
        Err(error) => {
            // Do not remove a half-imported instance: the already downloaded files are useful for
            // a retry and belong to the player once we created them.
            let _ = instance_id.take();
            let cancelled = cancel.load(Ordering::SeqCst) || error.code == "CANCELLED";
            if cancelled {
                emit_pack_progress(app, &op_key, None, "Импорт сборки отменён", None, "cancelled", None);
                Ok(None)
            } else {
                emit_pack_progress(
                    app,
                    &op_key,
                    None,
                    &format!("Не удалось импортировать «{title}». Файлы сохранены — можно повторить импорт или нажать «Починить сборку»"),
                    None,
                    "error",
                    Some(error.message.clone()),
                );
                Err(error)
            }
        }
    }
}

pub fn cancel_pack(state: &AppState, project_id: &str) {
    if let Some(flag) = state.modrinth_packs.lock().unwrap().get(project_id).cloned() {
        flag.store(true, Ordering::SeqCst);
    }
}

/// Best-effort repair: re-download tracked Modrinth content files that are missing.
pub async fn repair_tracked(
    data: &Path,
    settings: &Settings,
    _app: &AppHandle,
    instance_id: &str,
) -> AppResult<usize> {
    let game_dir = instances::game_dir_of(data, settings, instance_id)?;
    let snapshot = read_installed(&game_dir);
    if snapshot.projects.is_empty() {
        return Ok(0);
    }

    let mut repaired = 0usize;
    for (project_id, info) in snapshot.projects {
        if info.file.contains('/') || info.file.contains('\\') || info.version_id.is_empty() {
            continue;
        }

        // A disabled file belongs to the user: never touch it. A plain file is only considered
        // healthy when it passes the checksum/size check — `exists()` alone used to let truncated
        // mods survive every repair.
        let disabled = ["mods", "resourcepacks", "shaderpacks", "datapacks"].iter().any(|dir| {
            game_dir.join(dir).join(format!("{}.disabled", info.file)).exists()
        });
        if disabled {
            continue;
        }

        let kind = match api_project(&project_id).await {
            Ok(project) => match project_type(&project.project_type).as_str() {
                "resourcepack" => "resourcepack",
                "shader" => "shader",
                "datapack" => "datapack",
                "modpack" => continue,
                _ => "mod",
            },
            Err(_) => "mod",
        };

        let version = match api_version(&info.version_id).await {
            Ok(v) => v,
            Err(_) => continue,
        };
        let file = match primary_file(&version) {
            Ok(f) => f.clone(),
            Err(_) => continue,
        };
        let name = match safe_file_name(&file.filename) {
            Ok(n) => n,
            Err(_) => continue,
        };
        let dir = game_dir.join(content_dir_name(kind));
        if std::fs::create_dir_all(&dir).is_err() {
            continue;
        }
        let dest = match resolve_inside(&dir, &[&name]) {
            Ok(p) => p,
            Err(_) => continue,
        };
        let valid = is_file_valid(&dest, file.size, file.hashes.sha1.as_deref(), None);
        if !valid {
            let spec = DownloadSpec {
                url: file.url.clone(),
                dest: dest.clone(),
                sha1: file.hashes.sha1.clone(),
                sha256: None,
                size: file.size,
                purpose: "Восстановление Modrinth".to_string(),
            };
            if download_file(&spec, |_| {}).await.is_err() {
                continue;
            }
            repaired += 1;
        }

        let mut index = read_installed(&game_dir);
        index.projects.insert(
            project_id,
            InstalledProject {
                file: name,
                version_id: info.version_id,
            },
        );
        let _ = write_installed(&game_dir, &index);
    }

    Ok(repaired)
}
