//! Persistent local Minecraft servers: `servers.json` store, server cores and world linking.
//! Порт `src/main/serverStore.ts` + `src/main/serverCore.ts`.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::download::{self, DownloadSpec};
use crate::errors::{AppError, AppResult};
use crate::{java, net, paths, version_json, versions};

/// Server jar provider. The same ids are used by the renderer (`ServerCoreId`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServerCoreId {
    Vanilla,
    Paper,
    Folia,
    Purpur,
    Leaf,
    Fabric,
    Forge,
    Neoforge,
    Quilt,
    Mohist,
    Magma,
    Spigot,
    Waterfall,
    Velocity,
}

impl ServerCoreId {
    /// Same set as `SERVER_CORES` in `src/shared/types.ts`.
    #[allow(dead_code)]
    pub fn is_modded(self) -> bool {
        matches!(self, Self::Fabric | Self::Forge | Self::Neoforge | Self::Quilt | Self::Mohist | Self::Magma)
    }

    /// PaperMC's fill API project id (`fill.papermc.io/v3/projects/<project>`).
    fn fill_project(self) -> Option<&'static str> {
        match self {
            Self::Paper => Some("paper"),
            Self::Folia => Some("folia"),
            Self::Waterfall => Some("waterfall"),
            Self::Velocity => Some("velocity"),
            _ => None,
        }
    }
}

/// Helper mirroring the renderer's `isModdedServerCore`.
#[allow(dead_code)]
pub fn is_modded(core: ServerCoreId) -> bool {
    core.is_modded()
}

/// `ServerConfig` from `src/shared/types.ts` — field names must stay camelCase.
/// Old `servers.json` files have no `version`/limits; serde defaults keep them readable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub instance_id: String,
    pub world: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub core: ServerCoreId,
    pub port: u16,
    pub shared_world: bool,
    #[serde(default)]
    pub cpu_limit: Option<u32>,
    #[serde(default)]
    pub memory_limit_mb: Option<u32>,
    #[serde(default)]
    pub disk_limit_gb: Option<u32>,
    pub created_at: String,
}

impl ServerConfig {
    /// Same validation as the renderer's `serverConfigSchema`.
    pub fn validate(&self) -> AppResult<()> {
        is_server_id(&self.id).ok_or_else(|| AppError::new("SERVER_ID", "Некорректный ID сервера"))?;
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(AppError::new("INVALID_ARGS", "Название сервера должно быть от 1 до 64 символов"));
        }
        if !paths::is_instance_id(&self.instance_id) {
            return Err(AppError::new("INVALID_ARGS", "Некорректный ID инстанса"));
        }
        paths::safe_file_name(&self.world)?;
        validate_version(self.version.as_deref())?;
        validate_limits(self.cpu_limit, self.memory_limit_mb, self.disk_limit_gb)?;
        validate_port(self.port)?;
        if self.created_at.is_empty() {
            return Err(AppError::new("SERVER_STORE_INVALID", "Файл servers.json повреждён"));
        }
        Ok(())
    }
}

fn default_shared_world() -> bool {
    true
}

/// `ServerCreateInput` from `src/shared/schemas.ts` (`sharedWorld` and limits default to null there).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCreateInput {
    pub name: String,
    pub instance_id: String,
    pub world: String,
    #[serde(default)]
    pub version: Option<String>,
    pub core: ServerCoreId,
    pub port: u16,
    #[serde(default = "default_shared_world")]
    pub shared_world: bool,
    #[serde(default)]
    pub cpu_limit: Option<u32>,
    #[serde(default)]
    pub memory_limit_mb: Option<u32>,
    #[serde(default)]
    pub disk_limit_gb: Option<u32>,
}

/// `ServerUpdateInput` from `src/shared/schemas.ts`. A nullable field needs a nested
/// `Option` that distinguishes "absent" (keep the old value) from `null` (clear it);
/// serde maps a bare `null` to `None`, so these three use a small custom deserializer.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerUpdateInput {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default, deserialize_with = "nullable_limit")]
    pub cpu_limit: Option<Option<u32>>,
    #[serde(default, deserialize_with = "nullable_limit")]
    pub memory_limit_mb: Option<Option<u32>>,
    #[serde(default, deserialize_with = "nullable_limit")]
    pub disk_limit_gb: Option<Option<u32>>,
}

fn nullable_limit<'de, D>(deserializer: D) -> Result<Option<Option<u32>>, D::Error>
where
    D: Deserializer<'de>,
{
    use serde::de::Visitor;
    use std::fmt;

    struct LimitVisitor;
    impl<'de> Visitor<'de> for LimitVisitor {
        type Value = Option<Option<u32>>;

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("целое число 1..4096 или null")
        }

        /// serde_json maps a JSON `null` to `visit_unit`; this is an explicit "clear".
        fn visit_unit<E>(self) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            Ok(Some(None))
        }

        fn visit_none<E>(self) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            Ok(Some(None))
        }

        fn visit_u64<E>(self, value: u64) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            u32::try_from(value)
                .map(|value| Some(Some(value)))
                .map_err(|_| E::custom("Некорректное ограничение"))
        }

        fn visit_i64<E>(self, value: i64) -> Result<Self::Value, E>
        where
            E: serde::de::Error,
        {
            u32::try_from(value)
                .map(|value| Some(Some(value)))
                .map_err(|_| E::custom("Некорректное ограничение"))
        }
    }
    deserializer.deserialize_any(LimitVisitor)
}

/// `^[a-z0-9][a-z0-9_-]{0,63}$` — the same rule as `serverIdSchema` / `is_instance_id`.
pub fn is_server_id(id: &str) -> bool {
    paths::is_instance_id(id)
}

fn validate_port(port: u16) -> AppResult<()> {
    if port == 0 {
        return Err(AppError::new("SERVER_PORT", "Порт должен быть числом от 1 до 65535"));
    }
    Ok(())
}

/// The renderer accepts an empty version as "use the instance's version".
fn validate_version(value: Option<&str>) -> AppResult<Option<String>> {
    match value {
        Some(text) if !text.trim().is_empty() => {
            let version = text.trim();
            if !paths::is_version_id(version) {
                return Err(AppError::new("SERVER_VERSION", format!("Некорректная версия Minecraft: {version}")));
            }
            Ok(Some(version.to_string()))
        }
        _ => Ok(None),
    }
}

fn validate_limits(cpu: Option<u32>, memory: Option<u32>, disk: Option<u32>) -> AppResult<()> {
    if let Some(cpu) = cpu {
        if !(1..=100).contains(&cpu) {
            return Err(AppError::new("INVALID_ARGS", "CPU: 1–100%"));
        }
    }
    if let Some(memory) = memory {
        if !(512..=65536).contains(&memory) {
            return Err(AppError::new("INVALID_ARGS", "Память: 512–65536 МиБ"));
        }
    }
    if let Some(disk) = disk {
        if !(1..=4096).contains(&disk) {
            return Err(AppError::new("INVALID_ARGS", "Диск: 1–4096 ГиБ"));
        }
    }
    Ok(())
}

fn random_suffix() -> String {
    let bytes: [u8; 3] = rand::random();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn write_json_atomic(path: &Path, items: &[ServerConfig]) -> AppResult<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    let name = path.file_name().map(|v| v.to_string_lossy().to_string()).unwrap_or_else(|| "servers.json".to_string());
    let temp = parent.join(format!(".{name}.{}.tmp", std::process::id()));
    fs::write(&temp, serde_json::to_vec_pretty(items)?)?;
    if let Err(error) = fs::rename(&temp, path) {
        let _ = fs::remove_file(&temp);
        return Err(error.into());
    }
    Ok(())
}

/// Cached, atomically written list of persistent servers.
pub struct ServerStore {
    file: PathBuf,
    root: PathBuf,
    cache: Mutex<Option<Vec<ServerConfig>>>,
    write_lock: Mutex<()>,
}

impl ServerStore {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            file: data_dir.join("servers.json"),
            root: data_dir.join("servers"),
            cache: Mutex::new(None),
            write_lock: Mutex::new(()),
        }
    }

    /// Directory with the jar, properties and world link of one server.
    pub fn dir_for(&self, id: &str) -> AppResult<PathBuf> {
        if !is_server_id(id) {
            return Err(AppError::new("SERVER_ID", "Некорректный ID сервера"));
        }
        paths::resolve_inside(&self.root, &[id])
    }

    pub fn list(&self) -> AppResult<Vec<ServerConfig>> {
        let mut cache = self.cache.lock().unwrap();
        if let Some(items) = cache.as_ref() {
            return Ok(items.clone());
        }
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                *cache = Some(Vec::new());
                return Ok(Vec::new());
            }
            Err(error) => return Err(error.into()),
        };
        let raw: Value = serde_json::from_slice(&bytes).map_err(|_| AppError::new("SERVER_STORE_INVALID", "Файл servers.json повреждён"))?;
        if raw.is_null() {
            *cache = Some(Vec::new());
            return Ok(Vec::new());
        }
        let items: Vec<ServerConfig> = serde_json::from_value(raw)
            .map_err(|_| AppError::new("SERVER_STORE_INVALID", "Файл servers.json повреждён"))?;
        for item in &items {
            item.validate()?;
        }
        *cache = Some(items.clone());
        Ok(items)
    }

    pub fn get(&self, id: &str) -> AppResult<ServerConfig> {
        self.list()?
            .into_iter()
            .find(|item| item.id == id)
            .ok_or_else(|| AppError::new("SERVER_NOT_FOUND", "Сервер не найден"))
    }

    /// Serialized read-modify-write: two quick creates cannot overwrite each other.
    pub fn create(&self, input: ServerCreateInput) -> AppResult<ServerConfig> {
        let _write = self.write_lock.lock().unwrap();
        let mut items = self.list()?;
        validate_port(input.port)?;
        validate_limits(input.cpu_limit, input.memory_limit_mb, input.disk_limit_gb)?;
        let version = validate_version(input.version.as_deref())?;
        if items.iter().any(|item| item.port == input.port) {
            return Err(AppError::new("SERVER_PORT_USED", "Этот порт уже занят другим сервером"));
        }
        if !paths::is_instance_id(&input.instance_id) {
            return Err(AppError::new("INVALID_ARGS", "Некорректный ID инстанса"));
        }
        let name = input.name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(AppError::new("INVALID_ARGS", "Название сервера должно быть от 1 до 64 символов"));
        }
        let world = paths::safe_file_name(input.world.trim())?;
        let base = paths::slugify(name);
        let mut id = format!("{base}-{}", random_suffix());
        for _ in 0..100 {
            if !items.iter().any(|item| item.id == id) {
                break;
            }
            id = format!("{base}-{}", random_suffix());
        }
        if !is_server_id(&id) {
            return Err(AppError::new("SERVER_ID", "Не удалось создать ID сервера"));
        }
        let config = ServerConfig {
            id,
            name: name.to_string(),
            instance_id: input.instance_id,
            world,
            version,
            core: input.core,
            port: input.port,
            shared_world: input.shared_world,
            cpu_limit: input.cpu_limit,
            memory_limit_mb: input.memory_limit_mb,
            disk_limit_gb: input.disk_limit_gb,
            created_at: chrono::Utc::now().to_rfc3339(),
        };
        config.validate()?;
        items.push(config.clone());
        write_json_atomic(&self.file, &items)?;
        *self.cache.lock().unwrap() = Some(items);
        Ok(config)
    }

    /// Applies live edits from the control panel; a changed port is re-checked for conflicts.
    pub fn update(&self, input: ServerUpdateInput) -> AppResult<ServerConfig> {
        let _write = self.write_lock.lock().unwrap();
        let mut items = self.list()?;
        let index = items
            .iter()
            .position(|item| item.id == input.id)
            .ok_or_else(|| AppError::new("SERVER_NOT_FOUND", "Сервер не найден"))?;
        if let Some(port) = input.port {
            validate_port(port)?;
            if items.iter().any(|item| item.id != input.id && item.port == port) {
                return Err(AppError::new("SERVER_PORT_USED", "Этот порт уже занят другим сервером"));
            }
        }
        if let Some(name) = input.name.as_ref() {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 64 {
                return Err(AppError::new("INVALID_ARGS", "Название сервера должно быть от 1 до 64 символов"));
            }
        }
        let version = validate_version(input.version.as_deref())?;
        if let Some(value) = input.cpu_limit {
            validate_limits(value, None, None)?;
        }
        if let Some(value) = input.memory_limit_mb {
            validate_limits(None, value, None)?;
        }
        if let Some(value) = input.disk_limit_gb {
            validate_limits(None, None, value)?;
        }
        let next = &mut items[index];
        if let Some(name) = input.name {
            next.name = name.trim().to_string();
        }
        if input.version.is_some() {
            next.version = version;
        }
        if let Some(port) = input.port {
            next.port = port;
        }
        if let Some(cpu) = input.cpu_limit {
            next.cpu_limit = cpu;
        }
        if let Some(memory) = input.memory_limit_mb {
            next.memory_limit_mb = memory;
        }
        if let Some(disk) = input.disk_limit_gb {
            next.disk_limit_gb = disk;
        }
        next.validate()?;
        let updated = next.clone();
        write_json_atomic(&self.file, &items)?;
        *self.cache.lock().unwrap() = Some(items);
        Ok(updated)
    }

    pub fn remove(&self, id: &str) -> AppResult<()> {
        let _write = self.write_lock.lock().unwrap();
        let items = self.list()?;
        let removed = items.iter().find(|item| item.id == id).ok_or_else(|| AppError::new("SERVER_NOT_FOUND", "Сервер не найден"))?;
        let world = removed.world.clone();
        let next: Vec<ServerConfig> = items.into_iter().filter(|item| item.id != id).collect();
        write_json_atomic(&self.file, &next)?;
        *self.cache.lock().unwrap() = Some(next);
        // The world may be a symlink/junction into `.minecraft/saves`. Unlink it first so a
        // recursive removal of the runtime directory can never delete the single-player world.
        let dir = self.dir_for(id)?;
        remove_symlink(&dir.join(world))?;
        match fs::remove_dir_all(&dir) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}

/// Resolves (or downloads) the version JSON, including inherited versions.
async fn ensure_version(data: &Path, version: &str, report: &impl Fn(&str, Option<f64>)) -> AppResult<version_json::VersionJson> {
    if let Ok(json) = version_json::load_resolved_version(data, version) {
        return Ok(json);
    }
    let entry = versions::find(data, version).await?;
    let dest = paths::versions_dir(data).join(&entry.id).join(format!("{}.json", entry.id));
    report(&format!("Сервер: описание Minecraft {version}…"), None);
    download::download_file(
        &DownloadSpec {
            url: entry.url.clone(),
            dest: dest.clone(),
            sha1: Some(entry.sha1.clone()),
            sha256: None,
            size: None,
            purpose: format!("Сервер: описание Minecraft {version}"),
        },
        |_| {},
    )
    .await?;
    version_json::load_resolved_version(data, &entry.id)
}

/// Downloaded core. Forge/NeoForge install a bundle and must be started through `@args_file`.
#[derive(Debug, Clone)]
pub struct ServerJar {
    pub path: PathBuf,
    /// Human-readable core/build label for logs.
    pub label: String,
    pub java_major: u32,
    #[allow(dead_code)]
    pub launch: Option<ServerLaunch>,
}

#[derive(Debug, Clone)]
pub struct ServerLaunch {
    /// Path relative to the server directory, always with `/` separators.
    pub args_file: String,
}

#[derive(Debug, Deserialize)]
struct PaperDownload {
    url: String,
    size: Option<u64>,
    checksums: Option<PaperChecksums>,
}

#[derive(Debug, Deserialize)]
struct PaperChecksums {
    sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FillBuild {
    id: Option<Value>,
    downloads: Option<HashMap<String, PaperDownload>>,
}

#[derive(Debug, Deserialize)]
struct FillVersions {
    versions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct LeafBuild {
    id: Option<Value>,
    build: Option<Value>,
    downloads: Option<HashMap<String, PaperDownload>>,
}

#[derive(Debug, Deserialize)]
struct MohistBuild {
    id: Option<Value>,
    file_sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MagmaVersion {
    version: String,
    launcher_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FabricInstaller {
    version: String,
    stable: Option<bool>,
}

fn build_number(value: Option<&Value>) -> Option<String> {
    match value {
        Some(Value::String(text)) if !text.is_empty() => Some(text.clone()),
        Some(Value::Number(number)) => Some(number.to_string()),
        _ => None,
    }
}

/// Build ids are used in jar file names; never let an API response escape the version folder.
fn validate_build(build: &str) -> AppResult<()> {
    if build.is_empty()
        || build.len() > 40
        || !build.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b'+'))
    {
        return Err(AppError::new("SERVER_NO_JAR", "Некорректный номер сборки серверного ядра"));
    }
    Ok(())
}

/// Downloads one jar with 5%-step progress; used by every core provider.
async fn download_jar(
    url: &str,
    dest: &Path,
    sha1: Option<String>,
    sha256: Option<String>,
    size: Option<u64>,
    purpose: &str,
    label: &str,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<()> {
    report(label, None);
    let expected = size.unwrap_or(0);
    let mut done = 0u64;
    let mut last_report = 0u64;
    download::download_file(
        &DownloadSpec {
            url: url.to_string(),
            dest: dest.to_path_buf(),
            sha1,
            sha256,
            size,
            purpose: purpose.to_string(),
        },
        |bytes| {
            done += bytes;
            if expected > 0 && done.saturating_sub(last_report) > expected / 20 {
                last_report = done;
                report(label, Some((done as f64 / expected as f64).min(1.0)));
            }
        },
    )
    .await
}

fn pick_loader(list: &[versions::LoaderVersionEntry], label: &str) -> AppResult<String> {
    let chosen = list
        .iter()
        .find(|entry| entry.recommended)
        .or_else(|| list.iter().find(|entry| entry.stable))
        .or_else(|| list.first())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("{label} не публикует ядро для этой версии Minecraft")))?;
    Ok(chosen.version.clone())
}

fn installer_url(core: ServerCoreId, version: &str, loader: &str) -> AppResult<String> {
    match core {
        ServerCoreId::Forge => {
            let full = format!("{version}-{loader}");
            Ok(format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{full}/forge-{full}-installer.jar"))
        }
        ServerCoreId::Neoforge => Ok(format!(
            "https://maven.neoforged.net/releases/net/neoforged/neoforge/{loader}/neoforge-{loader}-installer.jar"
        )),
        _ => Err(AppError::new("SERVER_NO_JAR", "Ядро не поддерживает установщик Forge")),
    }
}

fn java_for(data: &Path, java_path: &str, java_major: u32) -> AppResult<String> {
    java::ensure_java(java_path, java_major, &paths::runtime_dir(data))
}

/// PaperMC's fill API (`paper`, `folia`, `waterfall`, `velocity`).
async fn fill_jar(
    core: ServerCoreId,
    version: &str,
    java_major: u32,
    _data: &Path,
    dir: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    let project = core.fill_project().ok_or_else(|| AppError::new("SERVER_NO_JAR", "Неизвестный проект PaperMC"))?;
    let base = format!("https://fill.papermc.io/v3/projects/{project}");
    let available: FillVersions = net::fetch_json(
        &format!("{base}/versions"),
        &format!("Сервер: версии {project}"),
    )
    .await?;
    let selected = if project == "velocity" {
        available.versions.last().cloned()
    } else {
        let prefix = format!("{version}.");
        available
            .versions
            .iter()
            .find(|item| item.as_str() == version || item.starts_with(&prefix))
            .cloned()
    }
    .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("{project} не публикует ядро для Minecraft {version}")))?;
    validate_build(&selected)?;
    report(&format!("Сервер: поиск сборки {project}…"), None);
    let api: FillBuild = net::fetch_json(
        &format!("{base}/versions/{}/builds/latest", urlencoding::encode(&selected)),
        &format!("Сервер: последняя сборка {project} для {selected}"),
    )
    .await?;
    let artifact = api
        .downloads
        .as_ref()
        .and_then(|items| items.get("server:default"))
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("{project} не публикует ядро для {selected}")))?;
    let build = build_number(api.id.as_ref()).unwrap_or_else(|| "latest".to_string());
    validate_build(&build)?;
    let path = dir.join(format!("{project}-{selected}-{build}.jar"));
    download_jar(
        &artifact.url,
        &path,
        None,
        artifact.checksums.as_ref().and_then(|checks| checks.sha256.clone()),
        artifact.size,
        &format!("Сервер: ядро {project} {selected}"),
        &format!("Сервер: скачивание {project}…"),
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("{project} #{build}"), java_major, launch: None })
}

async fn leaf_jar(
    version: &str,
    java_major: u32,
    dir: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    report("Сервер: поиск сборки Leaf…", None);
    let api: LeafBuild = net::fetch_json(
        &format!("https://dl.leafmc.one/v3/projects/leaf/versions/{}/builds/latest", urlencoding::encode(version)),
        &format!("Сервер: последняя сборка Leaf для {version}"),
    )
    .await?;
    let build = build_number(api.id.as_ref())
        .or_else(|| build_number(api.build.as_ref()))
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("Leaf не публикует ядро для Minecraft {version}")))?;
    validate_build(&build)?;
    let path = dir.join(format!("leaf-{version}-{build}.jar"));
    let artifact = api.downloads.as_ref().and_then(|items| items.get("server:default"));
    let (url, sha256, size) = match artifact {
        Some(artifact) => (artifact.url.clone(), artifact.checksums.as_ref().and_then(|c| c.sha256.clone()), artifact.size),
        None => (
            format!(
                "https://dl-data.leafmc.one/leaf/{}/{}/leaf-{}-{}.jar",
                urlencoding::encode(version),
                urlencoding::encode(&build),
                urlencoding::encode(version),
                urlencoding::encode(&build)
            ),
            None,
            None,
        ),
    };
    download_jar(
        &url,
        &path,
        None,
        sha256,
        size,
        &format!("Сервер: ядро Leaf {version}"),
        "Сервер: скачивание Leaf…",
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("leaf #{build}"), java_major, launch: None })
}

async fn purpur_jar(
    version: &str,
    java_major: u32,
    dir: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    report("Сервер: поиск сборки Purpur…", None);
    let api: LeafBuild = net::fetch_json(
        &format!("https://api.purpurmc.org/v2/purpur/{}/latest", urlencoding::encode(version)),
        &format!("Сервер: последняя сборка Purpur для {version}"),
    )
    .await?;
    let build = build_number(api.build.as_ref())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("Purpur не публикует ядро для Minecraft {version}")))?;
    validate_build(&build)?;
    let path = dir.join(format!("purpur-{version}-{build}.jar"));
    let url = format!(
        "https://api.purpurmc.org/v2/purpur/{}/{}/download",
        urlencoding::encode(version),
        urlencoding::encode(&build)
    );
    download_jar(
        &url,
        &path,
        None,
        None,
        None,
        &format!("Сервер: ядро Purpur {version}"),
        "Сервер: скачивание Purpur…",
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("purpur #{build}"), java_major, launch: None })
}

async fn mohist_jar(
    version: &str,
    java_major: u32,
    dir: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    report("Сервер: поиск сборки Mohist…", None);
    let api: MohistBuild = net::fetch_json(
        &format!("https://api.mohistmc.com/project/mohist/{}/builds/latest", urlencoding::encode(version)),
        &format!("Сервер: последняя сборка Mohist для {version}"),
    )
    .await?;
    let build = build_number(api.id.as_ref())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("Mohist не публикует ядро для Minecraft {version}")))?;
    validate_build(&build)?;
    let path = dir.join(format!("mohist-{version}-{build}.jar"));
    let url = format!(
        "https://api.mohistmc.com/project/mohist/{}/builds/{}/download",
        urlencoding::encode(version),
        urlencoding::encode(&build)
    );
    download_jar(
        &url,
        &path,
        None,
        api.file_sha256,
        None,
        &format!("Сервер: ядро Mohist {version}"),
        "Сервер: скачивание Mohist…",
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("mohist #{build}"), java_major, launch: None })
}

async fn magma_jar(
    java_major: u32,
    data: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    report("Сервер: поиск сборки Magma…", None);
    let api: MagmaVersion = net::fetch_json(
        "https://magmafoundation.org/api/versions/latest?limit=1",
        "Сервер: последняя сборка Magma",
    )
    .await?;
    let launcher_url = api
        .launcher_url
        .filter(|url| !url.is_empty())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", "Magma не предоставил ссылку на ядро"))?;
    validate_build(&api.version)?;
    let dir = paths::versions_dir(data).join("magma");
    fs::create_dir_all(&dir)?;
    let path = dir.join(format!("magma-{}-launcher.jar", api.version));
    download_jar(
        &launcher_url,
        &path,
        None,
        None,
        None,
        &format!("Сервер: ядро Magma {}", api.version),
        "Сервер: скачивание Magma…",
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("magma {}", api.version), java_major, launch: None })
}

/// Spigot has no downloadable jar: BuildTools compiles it locally (Git + Java required).
async fn spigot_jar(
    version: &str,
    java_major: u32,
    data: &Path,
    java_path: &str,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    let dir = paths::versions_dir(data).join("spigot");
    fs::create_dir_all(&dir)?;
    let tool = dir.join("BuildTools.jar");
    let java = java_for(data, java_path, java_major)?;
    if Command::new("git").arg("--version").output().is_err() {
        return Err(AppError::new("SERVER_BUILD_FAILED", "Для сборки Spigot нужен Git"));
    }
    download_jar(
        "https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar",
        &tool,
        None,
        None,
        None,
        "Сервер: BuildTools для Spigot",
        "Сервер: скачивание BuildTools…",
        report,
    )
    .await?;
    report(&format!("Сервер: сборка Spigot {version} (это может занять несколько минут)…"), None);
    let jar_arg = tool.to_string_lossy().to_string();
    let cwd = dir.to_string_lossy().to_string();
    let version_owned = version.to_string();
    let java_owned = java.clone();
    let outcome = tokio::task::spawn_blocking(move || {
        Command::new(java_owned)
            .args(["-jar", &jar_arg, "--rev", &version_owned])
            .current_dir(cwd)
            .output()
    })
    .await;
    let output = match outcome {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("BuildTools не запустился: {error}"))),
        Err(error) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("BuildTools не запустился: {error}"))),
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::new(
            "SERVER_BUILD_FAILED",
            format!("BuildTools не смог собрать Spigot (нужен Git и Java {java_major}): {stderr}"),
        ));
    }
    let path = dir.join(format!("spigot-{version}.jar"));
    if !path.is_file() {
        return Err(AppError::new("SERVER_NO_JAR", format!("BuildTools не создал spigot-{version}.jar")));
    }
    report("Сервер: Spigot собран", Some(1.0));
    Ok(ServerJar { path, label: format!("spigot {version}"), java_major, launch: None })
}

async fn fabric_jar(
    version: &str,
    java_major: u32,
    dir: &Path,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    let loader = pick_loader(&versions::loader_versions("fabric", version).await?, "Fabric")?;
    let installers: Vec<FabricInstaller> = net::fetch_json(
        "https://meta.fabricmc.net/v2/versions/installer",
        "Сервер: версии установщика Fabric",
    )
    .await?;
    let installer = installers
        .iter()
        .find(|entry| entry.stable.unwrap_or(false))
        .or_else(|| installers.first())
        .map(|entry| entry.version.clone())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", "Не найден установщик Fabric"))?;
    validate_build(&loader)?;
    validate_build(&installer)?;
    let path = dir.join(format!("fabric-{version}-{loader}.jar"));
    let url = format!(
        "https://meta.fabricmc.net/v2/versions/loader/{}/{}/{}/server/jar",
        urlencoding::encode(version),
        urlencoding::encode(&loader),
        urlencoding::encode(&installer)
    );
    download_jar(
        &url,
        &path,
        None,
        None,
        None,
        &format!("Сервер: ядро Fabric {version}"),
        "Сервер: скачивание Fabric…",
        report,
    )
    .await?;
    Ok(ServerJar { path, label: format!("fabric {loader}"), java_major, launch: None })
}

/// Скачивает установщик и запускает его в папке сервера; возвращает сгенерированный `@args`.
async fn installed_server(
    core: ServerCoreId,
    version: &str,
    java_major: u32,
    data: &Path,
    server_dir: &Path,
    java_path: &str,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    let title = if core == ServerCoreId::Forge { "Forge" } else { "NeoForge" };
    let loader = pick_loader(&versions::loader_versions(
        if core == ServerCoreId::Forge { "forge" } else { "neoforge" },
        version,
    ).await?, title)?;
    validate_build(&loader)?;
    let installer_url = installer_url(core, version, &loader)?;
    let file_name = installer_url
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| AppError::new("SERVER_NO_JAR", "Некорректная ссылка на установщик"))?;
    validate_build(file_name)?;
    cache_dir(data, version);
    let installer_path = paths::versions_dir(data).join(version).join(file_name);
    download_jar(
        &installer_url,
        &installer_path,
        None,
        None,
        None,
        &format!("Сервер: установщик {title} {version}"),
        &format!("Сервер: скачивание {title}…"),
        report,
    )
    .await?;
    let full = if core == ServerCoreId::Forge {
        format!("{version}-{loader}")
    } else {
        loader.clone()
    };
    let coord = if core == ServerCoreId::Forge {
        format!("net/minecraftforge/forge/{full}")
    } else {
        format!("net/neoforged/neoforge/{full}")
    };
    let args_name = if cfg!(windows) { "win_args.txt" } else { "unix_args.txt" };
    let args_file = format!("libraries/{coord}/{args_name}");
    let java = java_for(data, java_path, java_major)?;
    report(&format!("Сервер: установка {title} {full}…"), None);
    let java_arg = java.clone();
    let installer_arg = installer_path.to_string_lossy().to_string();
    let cwd = server_dir.to_string_lossy().to_string();
    let output = tokio::task::spawn_blocking(move || {
        Command::new(java_arg).args(["-jar", &installer_arg, "--installServer"]).current_dir(cwd).output()
    })
    .await;
    let output = match output {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("Установщик {title} не запустился: {error}"))),
        Err(error) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("Установщик {title} не запустился: {error}"))),
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::new(
            "SERVER_BUILD_FAILED",
            format!("Установщик {title} не смог подготовить сервер: {stderr}"),
        ));
    }
    let parts: Vec<&str> = args_file.split('/').filter(|part| !part.is_empty()).collect();
    let path = paths::resolve_inside(server_dir, &parts)?;
    if !path.is_file() {
        return Err(AppError::new("SERVER_NO_JAR", format!("{title} не создал файл запуска {args_file}")));
    }
    report(&format!("Сервер: {title} установлен"), Some(1.0));
    Ok(ServerJar {
        path,
        label: format!("{title} {full}"),
        java_major,
        launch: Some(ServerLaunch { args_file }),
    })
}

fn cache_dir(data: &Path, version: &str) -> PathBuf {
    let dir = paths::versions_dir(data).join(version);
    let _ = fs::create_dir_all(&dir);
    dir
}

async fn quilt_jar(
    version: &str,
    java_major: u32,
    data: &Path,
    server_dir: &Path,
    java_path: &str,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    let dir = paths::versions_dir(data).join("quilt");
    fs::create_dir_all(&dir)?;
    let installer = dir.join("quilt-installer.jar");
    download_jar(
        "https://quiltmc.org/api/v1/download-latest-installer/java-universal",
        &installer,
        None,
        None,
        None,
        "Сервер: установщик Quilt",
        "Сервер: скачивание Quilt…",
        report,
    )
    .await?;
    let java = java_for(data, java_path, java_major)?;
    report(&format!("Сервер: установка Quilt для {version}…"), None);
    let java_arg = java.clone();
    let installer_arg = installer.to_string_lossy().to_string();
    let version_arg = version.to_string();
    let cwd = server_dir.to_string_lossy().to_string();
    let output = tokio::task::spawn_blocking(move || {
        Command::new(java_arg)
            .args(["-jar", &installer_arg, "install", "server", &version_arg, "--download-server"])
            .current_dir(cwd)
            .output()
    })
    .await;
    let output = match output {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("Установщик Quilt не запустился: {error}"))),
        Err(error) => return Err(AppError::new("SERVER_BUILD_FAILED", format!("Установщик Quilt не запустился: {error}"))),
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::new("SERVER_BUILD_FAILED", format!("Установщик Quilt не смог подготовить сервер: {stderr}")));
    }
    let path = paths::resolve_inside(server_dir, &["quilt-server-launch.jar"])?;
    if !path.is_file() {
        return Err(AppError::new("SERVER_NO_JAR", "Quilt не создал quilt-server-launch.jar"));
    }
    report("Сервер: Quilt установлен", Some(1.0));
    // Quilt produces a runnable bootstrap jar, not an `@args` file.
    Ok(ServerJar { path, label: format!("quilt {version}"), java_major, launch: None })
}

/// Resolves and downloads the requested server core into the shared version cache;
/// installers (Forge/NeoForge/Quilt) and BuildTools write into `server_dir` itself.
pub async fn prepare_server_jar(
    core: ServerCoreId,
    version: &str,
    data: &Path,
    server_dir: &Path,
    java_path: &str,
    report: &impl Fn(&str, Option<f64>),
) -> AppResult<ServerJar> {
    if !paths::is_version_id(version) {
        return Err(AppError::new("SERVER_VERSION", format!("Некорректная версия Minecraft: {version}")));
    }
    let json = ensure_version(data, version, report).await?;
    let java_major = json.java_version.as_ref().and_then(|j| j.major_version).unwrap_or(8);
    let dir = cache_dir(data, version);
    fs::create_dir_all(server_dir)?;

    match core {
        ServerCoreId::Vanilla => {
            let artifact = json
                .downloads
                .as_ref()
                .and_then(|downloads| downloads.server.as_ref())
                .ok_or_else(|| AppError::new("SERVER_NO_JAR", format!("У Minecraft {version} нет серверного ядра в описании версии")))?;
            let path = dir.join("server.jar");
            download_jar(
                &artifact.url,
                &path,
                artifact.sha1.clone(),
                None,
                artifact.size,
                &format!("Сервер: ядро Minecraft {version}"),
                "Сервер: скачивание vanilla-ядра…",
                report,
            )
            .await?;
            Ok(ServerJar { path, label: "vanilla".to_string(), java_major, launch: None })
        }
        ServerCoreId::Paper | ServerCoreId::Folia | ServerCoreId::Waterfall | ServerCoreId::Velocity => {
            fill_jar(core, version, java_major, data, &dir, report).await
        }
        ServerCoreId::Purpur => purpur_jar(version, java_major, &dir, report).await,
        ServerCoreId::Leaf => leaf_jar(version, java_major, &dir, report).await,
        ServerCoreId::Mohist => mohist_jar(version, java_major, &dir, report).await,
        ServerCoreId::Magma => magma_jar(java_major, data, report).await,
        ServerCoreId::Spigot => spigot_jar(version, java_major, data, java_path, report).await,
        ServerCoreId::Fabric => fabric_jar(version, java_major, &dir, report).await,
        ServerCoreId::Forge | ServerCoreId::Neoforge => {
            installed_server(core, version, java_major, data, server_dir, java_path, report).await
        }
        ServerCoreId::Quilt => quilt_jar(version, java_major, data, server_dir, java_path, report).await,
    }
}

/// Creates a POSIX directory symlink (or an absolute `symlink_dir` on Windows) to the world.
pub fn link_world(src: &Path, dst: &Path) -> AppResult<()> {
    let src = fs::canonicalize(src)?;
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::symlink_metadata(dst) {
        Ok(metadata) if metadata.file_type().is_symlink() => remove_symlink(dst)?,
        Ok(_) => {
            return Err(AppError::new(
                "SERVER_WORLD_CONFLICT",
                format!("В папке сервера уже есть обычная папка «{}». Удали её вручную, чтобы подключить общий мир.", dst.file_name().unwrap_or_default().to_string_lossy()),
            ))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&src, dst)?;
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(&src, dst)?;
    #[cfg(not(any(unix, windows)))]
    return Err(AppError::new("SERVER_WORLD", "Общий мир не поддерживается на этой платформе"));
    Ok(())
}

/// Removes a symlink itself, never its target. Safe for file and directory links on Windows.
pub fn remove_symlink(path: &Path) -> AppResult<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            #[cfg(windows)]
            {
                if fs::remove_dir(path).is_err() {
                    fs::remove_file(path)?;
                }
            }
            #[cfg(not(windows))]
            fs::remove_file(path)?;
            Ok(())
        }
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(port: u16) -> ServerCreateInput {
        serde_json::from_value(json!({
            "name": "My Server",
            "instanceId": "test-pack",
            "world": "My World",
            "core": "vanilla",
            "port": port,
        }))
        .unwrap()
    }

    #[test]
    fn server_ids_follow_the_shared_regex() {
        assert!(is_server_id("a"));
        assert!(is_server_id("my-server_1"));
        assert!(!is_server_id("My-Server"));
        assert!(!is_server_id("-bad"));
        assert!(!is_server_id(&"a".repeat(65)));
    }

    #[test]
    fn all_fourteen_cores_parse_from_lowercase_ids() {
        let ids = [
            "vanilla", "paper", "folia", "purpur", "leaf", "fabric", "forge", "neoforge",
            "quilt", "mohist", "magma", "spigot", "waterfall", "velocity",
        ];
        for id in ids {
            let core: ServerCoreId = serde_json::from_value(json!(id)).unwrap_or_else(|e| panic!("{id}: {e}"));
            assert_eq!(serde_json::to_value(core).unwrap(), json!(id));
        }
        assert!(serde_json::from_value::<ServerCoreId>(json!("bukkit")).is_err());
        assert_eq!(
            ids.iter().filter(|id| is_modded(serde_json::from_value(json!(id)).unwrap())).count(),
            6
        );
    }

    #[test]
    fn create_input_accepts_version_limits_and_old_defaults() {
        let full: ServerCreateInput = serde_json::from_value(json!({
            "name": "Server", "instanceId": "pack", "world": "world", "core": "forge",
            "port": 25566, "version": "1.21.1", "cpuLimit": 50,
            "memoryLimitMb": 4096, "diskLimitGb": 10, "sharedWorld": false,
        }))
        .unwrap();
        assert_eq!(full.version.as_deref(), Some("1.21.1"));
        assert_eq!(full.cpu_limit, Some(50));
        assert_eq!(full.memory_limit_mb, Some(4096));
        assert_eq!(full.disk_limit_gb, Some(10));
        assert!(!full.shared_world);

        let legacy = input(25567);
        assert_eq!(legacy.version, None);
        assert_eq!(legacy.cpu_limit, None);
        assert!(legacy.shared_world);
        assert_eq!(
            serde_json::to_value(&ServerCreateInput {
                name: "x".into(), instance_id: "pack".into(), world: "w".into(),
                version: None, core: ServerCoreId::Vanilla, port: 25565,
                shared_world: true, cpu_limit: None, memory_limit_mb: None, disk_limit_gb: None,
            })
            .unwrap()["cpuLimit"],
            json!(null)
        );
    }

    #[test]
    fn legacy_servers_json_without_new_fields_is_read() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("servers.json"),
            json!([{
                "id": "old-server", "name": "Old", "instanceId": "pack", "world": "w",
                "core": "paper", "port": 25565, "sharedWorld": true,
                "createdAt": "2025-01-01T00:00:00Z"
            }])
            .to_string(),
        )
        .unwrap();
        let store = ServerStore::new(dir.path());
        let items = store.list().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].version, None);
        assert_eq!(items[0].disk_limit_gb, None);
        assert_eq!(items[0].core, ServerCoreId::Paper);
    }

    #[test]
    fn rejects_limits_outside_the_shared_ranges() {
        let mut config = ServerConfig {
            id: "server-1".into(), name: "Server".into(), instance_id: "pack".into(),
            world: "w".into(), version: None, core: ServerCoreId::Vanilla, port: 25565,
            shared_world: true, cpu_limit: Some(101), memory_limit_mb: None,
            disk_limit_gb: None, created_at: "now".into(),
        };
        assert!(config.validate().is_err());
        config.cpu_limit = Some(100);
        config.memory_limit_mb = Some(65536);
        config.disk_limit_gb = Some(4096);
        config.version = Some("1.21.1+build".into());
        assert!(config.validate().is_ok());
        config.version = Some("../bad".into());
        assert!(config.validate().is_err());
    }

    #[test]
    fn update_edits_fields_and_clears_nullable_limits() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let created = store.create({
            let mut data = input(25566);
            data.version = Some("1.20.1".into());
            data.cpu_limit = Some(30);
            data.memory_limit_mb = Some(2048);
            data.disk_limit_gb = Some(20);
            data
        }).unwrap();
        let next: ServerUpdateInput = serde_json::from_value(json!({
            "id": created.id, "name": " Renamed ", "version": "1.21.1",
            "cpuLimit": null, "memoryLimitMb": 8192, "port": 25567,
        }))
        .unwrap();
        let updated = store.update(next).unwrap();
        assert_eq!(updated.name, "Renamed");
        assert_eq!(updated.version.as_deref(), Some("1.21.1"));
        assert_eq!(updated.cpu_limit, None);
        assert_eq!(updated.memory_limit_mb, Some(8192));
        assert_eq!(updated.disk_limit_gb, Some(20));
        assert_eq!(updated.port, 25567);
        assert_eq!(ServerStore::new(dir.path()).get(&created.id).unwrap(), updated);

        // An absent field leaves the value untouched; a conflicting port is rejected.
        let untouched: ServerUpdateInput = serde_json::from_value(json!({ "id": created.id })).unwrap();
        assert_eq!(store.update(untouched).unwrap().version.as_deref(), Some("1.21.1"));
        let conflict: ServerUpdateInput = serde_json::from_value(json!({
            "id": created.id, "port": 25566
        }))
        .unwrap();
        // The original port is free now, so this must succeed.
        assert_eq!(store.update(conflict).unwrap().port, 25566);
    }

    #[test]
    fn update_rejects_conflicting_ports_and_missing_servers() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let first = store.create(input(25566)).unwrap();
        let second = store.create(input(25567)).unwrap();
        let conflict: ServerUpdateInput = serde_json::from_value(json!({
            "id": second.id, "port": first.port
        }))
        .unwrap();
        assert_eq!(store.update(conflict).unwrap_err().code, "SERVER_PORT_USED");
        let missing: ServerUpdateInput = serde_json::from_value(json!({ "id": "no-such-server" })).unwrap();
        assert_eq!(store.update(missing).unwrap_err().code, "SERVER_NOT_FOUND");
    }

    #[test]
    fn store_persists_configs_and_rejects_duplicate_ports() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let created = store.create(input(25566)).unwrap();
        assert!(is_server_id(&created.id));
        assert!(created.id.starts_with("my-server-"));
        assert_eq!(created.port, 25566);
        assert!(created.shared_world); // the renderer's default
        assert_eq!(store.list().unwrap(), vec![created.clone()]);

        // A fresh store has to read servers.json, not rely on the first store's cache.
        let fresh = ServerStore::new(dir.path());
        assert_eq!(fresh.get(&created.id).unwrap(), created);
        let duplicate = store.create(input(25566));
        assert!(duplicate.is_err());
        assert_eq!(duplicate.unwrap_err().code, "SERVER_PORT_USED");
        assert!(fresh.get("unknown").is_err());
    }

    #[test]
    fn store_remove_deletes_the_runtime_directory() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let created = store.create(input(25567)).unwrap();
        let runtime = store.dir_for(&created.id).unwrap();
        fs::create_dir_all(runtime.join("region")).unwrap();
        fs::write(runtime.join("server.properties"), b"online-mode=false").unwrap();

        store.remove(&created.id).unwrap();

        assert!(store.list().unwrap().is_empty());
        assert!(!runtime.exists());
    }

    #[cfg(unix)]
    #[test]
    fn linked_world_survives_server_removal() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let created = store.create(input(25568)).unwrap();
        let saves = dir.path().join("saves").join("My World");
        fs::create_dir_all(saves.join("region")).unwrap();
        fs::write(saves.join("level.dat"), b"level").unwrap();
        let runtime = store.dir_for(&created.id).unwrap();
        let link = runtime.join("My World");
        link_world(&saves, &link).unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(link.join("level.dat")).unwrap(), b"level");

        store.remove(&created.id).unwrap();

        assert!(!link.exists());
        assert_eq!(fs::read(saves.join("level.dat")).unwrap(), b"level");
        assert_eq!(fs::read(saves.join("region").join("..").join("level.dat")).unwrap(), b"level");
    }
}
