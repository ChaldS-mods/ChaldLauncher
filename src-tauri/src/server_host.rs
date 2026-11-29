//! Хостинг локального мира: серверное ядро, копия или ссылка на мир из saves и online-mode=false.
//! Порт `src/main/serverHost.ts` + `src/main/serverStats.ts`. Легачный `server:*` и постоянные
//! `servers:*` используют разные ключи состояния (`instance:<id>` и `server:<id>`), чтобы ID никогда не пересекались.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sysinfo::{ProcessesToUpdate, System};
use tauri::AppHandle;

use crate::errors::{AppError, AppResult};
use crate::persistent_servers::{self, ServerConfig, ServerCoreId, ServerCreateInput, ServerStore, ServerUpdateInput};
use crate::{server_config, server_sync};
use crate::{game, instances, java, paths, settings::Settings};

const MAX_LOG_LINES: usize = 5000;
const STATE_FILE: &str = "chald-server.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerInfo {
    pub instance_id: String,
    /// original folder name in `.minecraft/saves`
    pub world: String,
    pub version: String,
    pub port: u16,
    /// prepared server directory, next to `.minecraft` (legacy) or in `<data>/servers/<id>`
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jar: Option<String>,
    /// present only for persistent servers created through `servers:create`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub core: Option<ServerCoreId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_world: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerStatus {
    #[serde(flatten)]
    pub info: LocalServerInfo,
    pub running: bool,
    pub exit_code: Option<i32>,
}

/// `ServerStats` from `src/shared/types.ts`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStats {
    pub server_id: String,
    pub cpu_percent: f64,
    pub memory_mb: f64,
    pub disk_bytes: u64,
    pub uptime_sec: u64,
    pub cpu_limit: Option<u32>,
    pub memory_limit_mb: Option<u32>,
    pub disk_limit_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_stopped: Option<bool>,
}

type Running = Arc<Mutex<HashMap<String, Arc<Mutex<Child>>>>>;
type Logs = Arc<Mutex<HashMap<String, Vec<String>>>>;
type Exits = Arc<Mutex<HashMap<String, Option<i32>>>>;
type Tags = Arc<Mutex<HashMap<String, ServerTag>>>;
type Stdins = Arc<Mutex<HashMap<String, Arc<Mutex<Option<ChildStdin>>>>>>;
type Stats = Arc<Mutex<HashMap<String, ServerStats>>>;
type RuntimeConfigs = Arc<Mutex<HashMap<String, ServerConfig>>>;
type StartedAt = Arc<Mutex<HashMap<String, Instant>>>;
type LimitStopped = Arc<Mutex<HashSet<String>>>;

#[derive(Debug, Clone, Default)]
struct ServerTag {
    instance_id: String,
    server_id: Option<String>,
}

/// Keeps the sysinfo `System` alive between samples: the first refresh has no CPU delta.
struct ProcessSampler {
    system: Mutex<System>,
}

impl ProcessSampler {
    fn new() -> Self {
        Self { system: Mutex::new(System::new()) }
    }

    /// CPU percent of the machine's *total* capacity (100 = all cores busy), like `serverStats.ts`.
    fn sample(&self, pid: u32) -> (f64, f64) {
        if pid == 0 {
            return (0.0, 0.0);
        }
        let cores = core_count();
        let sys_pid = sysinfo::Pid::from_u32(pid);
        let mut system = self.system.lock().unwrap();
        system.refresh_processes(ProcessesToUpdate::Some(&[sys_pid]), false);
        match system.process(sys_pid) {
            Some(process) => (
                (f64::from(process.cpu_usage()) / cores as f64).clamp(0.0, 100.0),
                process.memory() as f64 / (1024.0 * 1024.0),
            ),
            None => (0.0, 0.0),
        }
    }
}

fn core_count() -> usize {
    std::thread::available_parallelism().map(|value| value.get()).unwrap_or(1).max(1)
}

fn effective_cpu(limit: u32) -> u32 {
    let cores = core_count() as u32;
    ((cores as f64 * f64::from(limit) / 100.0).round() as u32).clamp(1, cores)
}

fn nice_for(limit: u32) -> i32 {
    if limit >= 75 { 0 } else if limit >= 40 { 5 } else if limit >= 15 { 10 } else { 15 }
}

fn round_one(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Recursive size of a server directory. Symlinks (shared worlds) are not followed.
fn directory_size(dir: &Path) -> u64 {
    let mut total = 0u64;
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return 0,
    };
    for entry in entries.flatten() {
        let metadata = match fs::symlink_metadata(entry.path()) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            total = total.saturating_add(directory_size(&entry.path()));
        } else {
            total = total.saturating_add(metadata.len());
        }
    }
    total
}

pub struct ServerManager {
    running: Running,
    logs: Logs,
    exits: Exits,
    tags: Tags,
    stdins: Stdins,
    stats: Stats,
    runtime_configs: RuntimeConfigs,
    started_at: StartedAt,
    limit_stopped: LimitStopped,
    sampler: Arc<ProcessSampler>,
    store: ServerStore,
    data_dir: PathBuf,
}

/// Namespaced process/log/exit key: an ad-hoc host is keyed by instance, a persistent
/// server by its own id, so `server:host` and `servers:host` never share state.
fn key_for(server_id: Option<&str>, instance_id: &str) -> String {
    match server_id {
        Some(id) => format!("server:{id}"),
        None => format!("instance:{instance_id}"),
    }
}

fn paths_for(data: &Path, settings: &Settings, id: &str) -> AppResult<(PathBuf, PathBuf)> {
    let instance = instances::instance_dir(data, settings, id)?;
    Ok((instance.join(".minecraft").join("saves"), instance.join("server")))
}

/// Keeps unknown keys, only overrides the ones the launcher must control.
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

fn tag_of(tags: &Tags, key: &str) -> ServerTag {
    tags.lock().unwrap().get(key).cloned().unwrap_or_default()
}

fn push_log(app: &AppHandle, logs: &Logs, tags: &Tags, key: &str, line: String) {
    let mut map = logs.lock().unwrap();
    let entry = map.entry(key.to_string()).or_default();
    entry.push(line.clone());
    if entry.len() > MAX_LOG_LINES {
        entry.drain(..entry.len() - MAX_LOG_LINES);
    }
    drop(map);
    let tag = tag_of(tags, key);
    let mut payload = json!({ "instanceId": tag.instance_id, "line": line });
    if let Some(server_id) = tag.server_id {
        payload["serverId"] = json!(server_id);
    }
    game::emit(app, "server:log", payload);
}

fn progress(app: &AppHandle, tags: &Tags, key: &str, label: &str, fraction: Option<f64>, status: &str) {
    let tag = tag_of(tags, key);
    let op_id = tag.server_id.clone().unwrap_or_else(|| tag.instance_id.clone());
    game::emit(app, "op:progress", json!({
        "opId": format!("server:{op_id}"),
        "kind": "server",
        "instanceId": tag.instance_id,
        "label": label,
        "fraction": fraction,
        "status": status,
        "message": Value::Null,
    }));
}

fn emit_status(app: &AppHandle, tags: &Tags, key: &str, status: &str, exit_code: Option<i32>) {
    let tag = tag_of(tags, key);
    let mut payload = json!({
        "instanceId": tag.instance_id,
        "status": status,
        "exitCode": exit_code,
    });
    if let Some(server_id) = tag.server_id {
        payload["serverId"] = json!(server_id);
    }
    game::emit(app, "server:status", payload);
}

fn pipe(app: AppHandle, logs: Logs, tags: Tags, key: String, mut stream: impl Read + Send + 'static) {
    thread::spawn(move || {
        let mut reader = BufReader::new(&mut stream);
        let mut line = String::new();
        while reader.read_line(&mut line).unwrap_or(0) > 0 {
            push_log(&app, &logs, &tags, &key, line.trim_end_matches(['\r', '\n']).to_string());
            line.clear();
        }
    });
}

fn version_for(data: &Path, settings: &Settings, id: &str) -> AppResult<String> {
    let meta = instances::read_meta_at(data, settings, id)?;
    let version = if meta.mc_version.is_empty() {
        meta.version_id.clone().unwrap_or_default()
    } else {
        meta.mc_version
    };
    if version.is_empty() {
        return Err(AppError::new("SERVER_VERSION", "Неизвестна версия Minecraft инстанса"));
    }
    Ok(version)
}

struct ServerStart {
    /// `None` is the legacy ad-hoc `server:host` flow (copy into `<instance>/server`).
    config: Option<ServerConfig>,
    instance_id: String,
    world: String,
    name: String,
    core: ServerCoreId,
    port: u16,
    /// Explicit version from `ServerConfig`, or the instance's version for legacy hosts.
    version: String,
    cpu_limit: Option<u32>,
    memory_limit_mb: Option<u32>,
    disk_limit_gb: Option<u32>,
    shared_world: bool,
    key: String,
}

/// Destination entries can be old symlinks from a previous start. Never write through them.
fn prepare_destination(dst: &Path, is_dir: bool) -> AppResult<()> {
    match fs::symlink_metadata(dst) {
        Ok(metadata) if metadata.file_type().is_symlink() => persistent_servers::remove_symlink(dst),
        Ok(metadata) if metadata.is_dir() == is_dir => Ok(()),
        Ok(metadata) if metadata.is_dir() => {
            fs::remove_dir_all(dst)?;
            Ok(())
        }
        Ok(_) => {
            fs::remove_file(dst)?;
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

/// Recreates a symlink from the instance; the target is never dereferenced while copying.
fn recreate_symlink(src: &Path, dst: &Path) -> AppResult<()> {
    let target = fs::read_link(src)?;
    #[cfg(windows)]
    let target = if target.is_relative() {
        src.parent()
            .and_then(|parent| fs::canonicalize(parent.join(&target)).ok())
            .unwrap_or(target)
    } else {
        target
    };
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, dst)?;
    #[cfg(windows)]
    {
        let is_dir = fs::metadata(src).map(|meta| meta.is_dir()).unwrap_or(true);
        if is_dir {
            std::os::windows::fs::symlink_dir(&target, dst)?;
        } else {
            std::os::windows::fs::symlink_file(&target, dst)?;
        }
    }
    #[cfg(not(any(unix, windows)))]
    return Err(AppError::new("SERVER_FILES", "Символические ссылки не поддерживаются"));
    Ok(())
}

/// Recursive copy that preserves symlinks instead of following them.
fn copy_tree(from: &Path, to: &Path) -> AppResult<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let src = paths::resolve_inside(from, &[&name])?;
        let dst = paths::resolve_inside(to, &[&name])?;
        let metadata = fs::symlink_metadata(&src)?;
        if metadata.file_type().is_symlink() {
            persistent_servers::remove_symlink(&dst)?;
            recreate_symlink(&src, &dst)?;
            continue;
        }
        prepare_destination(&dst, metadata.is_dir())?;
        if metadata.is_dir() {
            copy_tree(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

impl ServerManager {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            running: Arc::new(Mutex::new(HashMap::new())),
            logs: Arc::new(Mutex::new(HashMap::new())),
            exits: Arc::new(Mutex::new(HashMap::new())),
            tags: Arc::new(Mutex::new(HashMap::new())),
            stdins: Arc::new(Mutex::new(HashMap::new())),
            stats: Arc::new(Mutex::new(HashMap::new())),
            runtime_configs: Arc::new(Mutex::new(HashMap::new())),
            started_at: Arc::new(Mutex::new(HashMap::new())),
            limit_stopped: Arc::new(Mutex::new(HashSet::new())),
            sampler: Arc::new(ProcessSampler::new()),
            store: ServerStore::new(data_dir),
            data_dir: data_dir.to_path_buf(),
        }
    }

    /// Incrementally mirrors the instance into the server folder. Only changed files are copied;
    /// local config edits are kept and client-only mods never reach the dedicated server.
    fn sync_instance_files(&self, game_dir: &Path, server: &Path) -> AppResult<server_sync::SyncReport> {
        server_sync::sync_instance_content(game_dir, server, false)
    }

    fn logs_key(&self, key: &str) -> Vec<String> {
        self.logs.lock().unwrap().get(key).cloned().unwrap_or_default()
    }

    fn clear_runtime(&self, key: &str) {
        self.stdins.lock().unwrap().remove(key);
        self.stats.lock().unwrap().remove(key);
        self.runtime_configs.lock().unwrap().remove(key);
        self.started_at.lock().unwrap().remove(key);
    }

    fn stop_key(&self, key: &str) {
        self.clear_runtime(key);
        if let Some(child) = self.running.lock().unwrap().get(key).cloned() {
            if let Ok(mut child) = child.lock() {
                let _ = child.kill();
            }
        }
    }

    // ---- legacy ad-hoc API (`server:*`) ---------------------------------------------------------

    pub fn logs(&self, id: &str) -> Vec<String> {
        self.logs_key(&key_for(None, id))
    }

    pub fn stop(&self, id: &str) {
        self.stop_key(&key_for(None, id));
    }

    pub fn status(&self, data: &Path, settings: &Settings, id: &str) -> AppResult<Option<LocalServerStatus>> {
        if !paths::is_instance_id(id) {
            return Err(AppError::new("INVALID_ARGS", "Некорректный ID инстанса"));
        }
        let (_, server) = paths_for(data, settings, id)?;
        let text = match fs::read_to_string(server.join(STATE_FILE)) {
            Ok(text) => text,
            Err(_) => return Ok(None),
        };
        let info: LocalServerInfo = match serde_json::from_str(&text) {
            Ok(info) => info,
            Err(_) => return Ok(None),
        };
        if info.instance_id != id {
            return Ok(None);
        }
        let key = key_for(None, id);
        Ok(Some(LocalServerStatus {
            info,
            running: self.running.lock().unwrap().contains_key(&key),
            exit_code: *self.exits.lock().unwrap().get(&key).unwrap_or(&None),
        }))
    }

    /// Downloads the vanilla server jar, copies the chosen world, writes server.properties and starts Java.
    pub async fn host(
        &self,
        app: &AppHandle,
        data: &Path,
        settings: &Settings,
        id: &str,
        world: &str,
        port: u16,
    ) -> AppResult<LocalServerStatus> {
        let start = ServerStart {
            config: None,
            instance_id: id.to_string(),
            world: world.to_string(),
            name: world.to_string(),
            core: ServerCoreId::Vanilla,
            port,
            version: version_for(data, settings, id).unwrap_or_default(),
            cpu_limit: None,
            memory_limit_mb: None,
            disk_limit_gb: None,
            shared_world: false,
            key: key_for(None, id),
        };
        self.start(app, data, settings, start).await
    }

    // ---- persistent servers (`servers:*`) -------------------------------------------------------

    pub fn list_servers(&self) -> AppResult<Vec<ServerConfig>> {
        self.store.list()
    }

    pub fn create_server(&self, mut input: ServerCreateInput, settings: &Settings) -> AppResult<ServerConfig> {
        if !paths::is_instance_id(&input.instance_id) {
            return Err(AppError::new("INVALID_ARGS", "Некорректный ID инстанса"));
        }
        input.world = paths::safe_file_name(input.world.trim())?;
        let version = input.version.as_deref().unwrap_or_default().trim().to_string();
        let version = if version.is_empty() {
            version_for(&self.data_dir, settings, &input.instance_id)?
        } else {
            version
        };
        if !paths::is_version_id(&version) {
            return Err(AppError::new("SERVER_VERSION", format!("Некорректная версия Minecraft: {version}")));
        }
        input.version = Some(version);
        let (saves, _) = paths_for(&self.data_dir, settings, &input.instance_id)?;
        if !saves.join(&input.world).is_dir() {
            return Err(AppError::new("SERVER_WORLD", format!("Мир «{}» не найден в saves этого инстанса", input.world)));
        }
        self.store.create(input)
    }

    pub fn update_server(&self, input: ServerUpdateInput) -> AppResult<ServerConfig> {
        let previous = self.store.get(&input.id).ok();
        let next = self.store.update(input)?;
        let key = key_for(Some(&next.id), &next.instance_id);
        if let Some(current) = self.runtime_configs.lock().unwrap().get_mut(&key) {
            *current = next.clone();
        }
        if let Some(previous) = previous {
            if previous.port != next.port {
                eprintln!("[server] порт {} изменится после перезапуска", next.port);
            }
        }
        Ok(next)
    }

    pub fn remove_server(&self, id: &str) -> AppResult<()> {
        let key = key_for(Some(id), "");
        self.stop_key(&key);
        self.limit_stopped.lock().unwrap().remove(&key);
        self.tags.lock().unwrap().remove(&key);
        self.store.remove(id)
    }

    pub fn stop_server(&self, id: &str) {
        let key = key_for(Some(id), "");
        self.limit_stopped.lock().unwrap().remove(&key);
        self.stop_key(&key);
    }

    pub fn logs_server(&self, id: &str) -> AppResult<Vec<String>> {
        Ok(self.logs_key(&key_for(Some(id), "")))
    }

    pub fn stats_server(&self, id: &str) -> AppResult<Option<ServerStats>> {
        self.store.get(id)?;
        Ok(self.stats.lock().unwrap().get(&key_for(Some(id), "")).cloned())
    }

    /// Folder holding the server jar, configs and world link.
    pub fn folder_of(&self, id: &str) -> AppResult<PathBuf> {
        self.store.dir_for(id)
    }

    pub fn config_files(&self, id: &str) -> AppResult<Vec<server_config::ConfigFileView>> {
        server_config::list_config_files(&self.folder_of(id)?)
    }

    pub fn read_config(&self, id: &str, name: &str) -> AppResult<String> {
        server_config::read_config_file(&self.folder_of(id)?, name)
    }

    pub fn write_config(&self, id: &str, name: &str, content: &str) -> AppResult<()> {
        server_config::write_config_file(&self.folder_of(id)?, name, content)
    }

    pub fn apply_preset(&self, id: &str, preset: &str) -> AppResult<Vec<String>> {
        server_config::apply_config_preset(&self.folder_of(id)?, preset)
    }

    /// Explicit sync from the control panel. `force` overwrites locally edited files.
    pub fn sync_server(&self, id: &str, force: bool, data: &Path, settings: &Settings) -> AppResult<server_sync::ServerSyncResult> {
        let config = self.store.get(id)?;
        let (saves, _) = paths_for(data, settings, &config.instance_id)?;
        let game_dir = saves.parent().ok_or_else(|| AppError::new("SERVER_FILES", "Не удалось найти папку инстанса"))?;
        let report = server_sync::sync_instance_content(game_dir, &self.store.dir_for(id)?, force)?;
        Ok(report.result)
    }

    /// Sends a console command to a running server; newlines are sanitized.
    pub fn command_server(&self, id: &str, command: &str) -> AppResult<()> {
        let key = key_for(Some(id), "");
        let stdin = self
            .stdins
            .lock()
            .unwrap()
            .get(&key)
            .cloned()
            .ok_or_else(|| AppError::new("SERVER_NOT_RUNNING", "Сервер не запущен — команда не отправлена"))?;
        let mut guard = stdin.lock().unwrap();
        let stream = guard
            .as_mut()
            .ok_or_else(|| AppError::new("SERVER_NOT_RUNNING", "Сервер не запущен — команда не отправлена"))?;
        let sanitized: String = command.chars().map(|ch| if ch == '\r' || ch == '\n' { ' ' } else { ch }).collect();
        let command = sanitized.trim();
        if command.is_empty() {
            return Ok(());
        }
        writeln!(stream, "{command}").map_err(|error| AppError::new("SERVER_COMMAND", format!("Не удалось отправить команду: {error}")))?;
        stream.flush().map_err(|error| AppError::new("SERVER_COMMAND", format!("Не удалось отправить команду: {error}")))?;
        Ok(())
    }

    pub fn status_server(&self, data: &Path, settings: &Settings, id: &str) -> AppResult<Option<LocalServerStatus>> {
        let config = match self.store.get(id) {
            Ok(config) => config,
            Err(error) if error.code == "SERVER_NOT_FOUND" || error.code == "SERVER_ID" => return Ok(None),
            Err(error) => return Err(error),
        };
        let key = key_for(Some(id), &config.instance_id);
        let dir = self.store.dir_for(id)?;
        let saved: Option<LocalServerInfo> = fs::read_to_string(dir.join(STATE_FILE))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok());
        let version = config
            .version
            .clone()
            .filter(|version| !version.is_empty())
            .or_else(|| saved.as_ref().filter(|info| !info.version.is_empty()).map(|info| info.version.clone()))
            .unwrap_or_else(|| version_for(data, settings, &config.instance_id).unwrap_or_default());
        let info = LocalServerInfo {
            instance_id: config.instance_id.clone(),
            world: config.world.clone(),
            version,
            port: config.port,
            path: dir.to_string_lossy().to_string(),
            jar: saved.as_ref().and_then(|info| info.jar.clone()),
            server_id: Some(id.to_string()),
            name: Some(config.name.clone()),
            core: Some(config.core),
            shared_world: Some(config.shared_world),
            created_at: Some(config.created_at.clone()),
        };
        Ok(Some(LocalServerStatus {
            info,
            running: self.running.lock().unwrap().contains_key(&key),
            exit_code: *self.exits.lock().unwrap().get(&key).unwrap_or(&None),
        }))
    }

    pub async fn host_server(&self, app: &AppHandle, data: &Path, settings: &Settings, id: &str) -> AppResult<LocalServerStatus> {
        let config = self.store.get(id)?;
        let version = config
            .version
            .clone()
            .filter(|version| !version.is_empty())
            .unwrap_or_else(|| version_for(data, settings, &config.instance_id).unwrap_or_default());
        let start = ServerStart {
            config: Some(config.clone()),
            instance_id: config.instance_id.clone(),
            world: config.world.clone(),
            name: config.name.clone(),
            core: config.core,
            port: config.port,
            version,
            cpu_limit: config.cpu_limit,
            memory_limit_mb: config.memory_limit_mb,
            disk_limit_gb: config.disk_limit_gb,
            shared_world: config.shared_world,
            key: key_for(Some(id), &config.instance_id),
        };
        self.start(app, data, settings, start).await
    }

    // ---- shared implementation ------------------------------------------------------------------

    async fn start(&self, app: &AppHandle, data: &Path, settings: &Settings, start: ServerStart) -> AppResult<LocalServerStatus> {
        let key = start.key.clone();
        let result = self.start_inner(app, data, settings, start).await;
        if result.is_err() && self.tags.lock().unwrap().contains_key(&key) {
            progress(app, &self.tags, &key, "Не удалось запустить сервер", None, "error");
        }
        result
    }

    async fn start_inner(&self, app: &AppHandle, data: &Path, settings: &Settings, start: ServerStart) -> AppResult<LocalServerStatus> {
        let key = start.key.clone();
        if self.running.lock().unwrap().contains_key(&key) {
            return Err(AppError::new("SERVER_RUNNING", "Сервер уже запущен. Сначала останови его."));
        }
        if start.port == 0 {
            return Err(AppError::new("SERVER_PORT", "Порт должен быть числом от 1 до 65535"));
        }
        let world = paths::safe_file_name(&start.world)?;
        let (saves, legacy_server) = paths_for(data, settings, &start.instance_id)?;
        let src = saves.join(&world);
        if !src.is_dir() {
            return Err(AppError::new("SERVER_WORLD", format!("Мир «{world}» не найден в saves этого инстанса")));
        }
        // Persistent servers use the version selected in the dialog; ad-hoc hosts still read the instance.
        let version = if start.version.trim().is_empty() {
            version_for(data, settings, &start.instance_id)?
        } else {
            start.version.trim().to_string()
        };
        if !paths::is_version_id(&version) {
            return Err(AppError::new("SERVER_VERSION", format!("Некорректная версия Minecraft: {version}")));
        }
        let run_config = start.config.clone().unwrap_or_else(|| ServerConfig {
            id: format!("adhoc-{}", start.instance_id),
            name: start.name.clone(),
            instance_id: start.instance_id.clone(),
            world: world.clone(),
            version: Some(version.clone()),
            core: start.core,
            port: start.port,
            shared_world: start.shared_world,
            cpu_limit: start.cpu_limit,
            memory_limit_mb: start.memory_limit_mb,
            disk_limit_gb: start.disk_limit_gb,
            created_at: String::new(),
        });

        self.tags.lock().unwrap().insert(
            key.clone(),
            ServerTag {
                instance_id: start.instance_id.clone(),
                server_id: start.config.as_ref().map(|config| config.id.clone()),
            },
        );
        let report = |label: &str, fraction: Option<f64>| progress(app, &self.tags, &key, label, fraction, "running");
        report(&format!("Сервер: ядро Minecraft {version}…"), None);

        let server = match &start.config {
            Some(config) => self.store.dir_for(&config.id)?,
            None => legacy_server,
        };
        fs::create_dir_all(&server)?;
        // Sync before preparing the core: Forge/NeoForge installers write into the server dir.
        report("Сервер: синхронизация содержимого инстанса…", None);
        let game_dir = saves.parent().unwrap_or(&saves);
        let sync = self.sync_instance_files(game_dir, &server)?;
        if !sync.touched.is_empty() {
            push_log(
                app,
                &self.logs,
                &self.tags,
                &key,
                format!("[server] синхронизация инстанса: {}", sync.touched.join(", ")),
            );
        }
        if sync.result.preserved > 0 {
            push_log(app, &self.logs, &self.tags, &key, format!("[server] локальные правки сохранены: {} файл(ов)", sync.result.preserved));
        }
        if !sync.result.skipped_mods.is_empty() {
            push_log(app, &self.logs, &self.tags, &key, format!("[server] клиентские моды не запускаются на сервере и удалены: {}", sync.result.skipped_mods.join(", ")));
        }
        let jar_spec = persistent_servers::prepare_server_jar(
            start.core,
            &version,
            data,
            &server,
            &settings.java_path,
            &report,
        )
        .await?;

        report("Сервер: подготовка мира…", None);
        let dst = server.join(&world);
        if start.shared_world {
            persistent_servers::link_world(&src, &dst)?;
        } else if !dst.is_dir() {
            copy_tree(&src, &dst)?;
        } else {
            push_log(app, &self.logs, &self.tags, &key, format!("[server] использую уже скопированный мир «{world}»"));
        }
        let old = fs::read_to_string(server.join("server.properties")).unwrap_or_default();
        let port_s = start.port.to_string();
        let motd = format!("ChaldLauncher: {}", if start.name.is_empty() { world.clone() } else { start.name.clone() });
        let props = properties_with(&old, &[
            ("online-mode", "false"),
            ("level-name", &world),
            ("server-port", &port_s),
            ("motd", &motd),
        ]);
        fs::write(server.join("server.properties"), props)?;
        // Vanilla checks eula.txt, not server.properties — accept it on the user's behalf.
        fs::write(server.join("eula.txt"), "eula=true\n")?;

        let java_path = java::ensure_java(&settings.java_path, jar_spec.java_major, &paths::runtime_dir(data))?;
        let min_mb = settings.memory_min_mb.max(512);
        let max_mb = run_config.memory_limit_mb.unwrap_or(settings.memory_max_mb).max(min_mb);
        let min_mb = min_mb.min(max_mb);
        let mut jvm_args = vec![format!("-Xms{min_mb}M"), format!("-Xmx{max_mb}M")];
        if let Some(cpu) = run_config.cpu_limit {
            jvm_args.push(format!("-XX:ActiveProcessorCount={}", effective_cpu(cpu)));
        }
        // Forge/NeoForge generate an @args server bundle; their heap settings live in this file.
        let mut launch_args = Vec::new();
        if let Some(launch) = &jar_spec.launch {
            fs::write(server.join("user_jvm_args.txt"), format!("{}\n", jvm_args.join("\n")))?;
            launch_args.push(format!("@{}", launch.args_file));
            launch_args.push("nogui".to_string());
        } else {
            launch_args.extend(jvm_args);
            launch_args.push("-jar".to_string());
            launch_args.push(jar_spec.path.to_string_lossy().to_string());
            launch_args.push("nogui".to_string());
        }

        let persistent = start.config.as_ref();
        let info = LocalServerInfo {
            instance_id: start.instance_id.clone(),
            world: world.clone(),
            version: version.clone(),
            port: start.port,
            path: server.to_string_lossy().to_string(),
            jar: persistent.map(|_| jar_spec.path.to_string_lossy().to_string()),
            server_id: persistent.map(|config| config.id.clone()),
            name: persistent.map(|config| config.name.clone()),
            core: persistent.map(|config| config.core),
            shared_world: persistent.map(|config| config.shared_world),
            created_at: persistent.map(|config| config.created_at.clone()),
        };
        self.logs.lock().unwrap().insert(key.clone(), Vec::new());
        let mut command = Command::new(&java_path);
        command
            .args(&launch_args)
            .current_dir(&server)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = command.spawn().map_err(|e| AppError::new("SERVER_SPAWN_FAILED", format!("Не удалось запустить сервер: {e}")))?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let handle: Arc<Mutex<Child>> = Arc::new(Mutex::new(child));
        self.running.lock().unwrap().insert(key.clone(), handle.clone());
        self.stdins.lock().unwrap().insert(key.clone(), Arc::new(Mutex::new(stdin)));
        self.runtime_configs.lock().unwrap().insert(key.clone(), run_config.clone());
        self.started_at.lock().unwrap().insert(key.clone(), Instant::now());
        self.limit_stopped.lock().unwrap().remove(&key);
        self.stats.lock().unwrap().remove(&key);
        self.exits.lock().unwrap().remove(&key);
        // The legacy ad-hoc log line stays byte-for-byte compatible; persistent servers also
        // show which core (and build) was prepared.
        let core_label = if start.config.is_some() {
            format!(" · {}", jar_spec.label)
        } else {
            String::new()
        };
        push_log(
            app,
            &self.logs,
            &self.tags,
            &key,
            format!(
                "[server] {} · Minecraft {version} · порт {}{} · online-mode=false",
                start.name,
                start.port,
                core_label
            ),
        );
        push_log(
            app,
            &self.logs,
            &self.tags,
            &key,
            format!(
                "[server] ограничения: CPU {}, RAM {}, диск {}",
                run_config.cpu_limit.map(|value| format!("{value}%")).unwrap_or_else(|| "без лимита".to_string()),
                run_config.memory_limit_mb.map(|value| format!("{value} МиБ")).unwrap_or_else(|| "глобально".to_string()),
                run_config.disk_limit_gb.map(|value| format!("{value} ГиБ")).unwrap_or_else(|| "без лимита".to_string()),
            ),
        );
        if start.shared_world {
            push_log(app, &self.logs, &self.tags, &key, "[server] общий мир: изменения сохраняются прямо в saves инстанса".to_string());
        }
        if let Some(out) = stdout {
            pipe(app.clone(), self.logs.clone(), self.tags.clone(), key.clone(), out);
        }
        if let Some(err) = stderr {
            pipe(app.clone(), self.logs.clone(), self.tags.clone(), key.clone(), err);
        }

        #[cfg(unix)]
        if let Some(cpu) = run_config.cpu_limit {
            let pid = handle.lock().unwrap().id();
            let nice = nice_for(cpu);
            let result = Command::new("renice").args(["-n", &nice.to_string(), "-p", &pid.to_string()]).output();
            if result.map(|output| output.status.success()).unwrap_or(false) {
                push_log(app, &self.logs, &self.tags, &key, format!("[server] приоритет CPU снижен (nice {nice})"));
            }
        }

        let watch_app = app.clone();
        let watch_running = self.running.clone();
        let watch_logs = self.logs.clone();
        let watch_tags = self.tags.clone();
        let watch_exits = self.exits.clone();
        let watch_stdin = self.stdins.clone();
        let watch_limit = self.limit_stopped.clone();
        let watch_key = key.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(150));
            let exited = match watch_running.lock().unwrap().get(&watch_key).cloned() {
                Some(handle) => match handle.lock().unwrap().try_wait() {
                    Ok(Some(status)) => Some(status.code()),
                    Ok(None) => None,
                    Err(_) => Some(None),
                },
                None => break,
            };
            if let Some(code) = exited {
                watch_running.lock().unwrap().remove(&watch_key);
                watch_stdin.lock().unwrap().remove(&watch_key);
                watch_exits.lock().unwrap().insert(watch_key.clone(), code);
                push_log(
                    &watch_app,
                    &watch_logs,
                    &watch_tags,
                    &watch_key,
                    format!("[server] процесс завершён, код: {}", code.map(|c| c.to_string()).unwrap_or_else(|| "?".to_string())),
                );
                let limited = watch_limit.lock().unwrap().remove(&watch_key);
                let status = if code.unwrap_or(0) == 0 || limited { "exited" } else { "crashed" };
                emit_status(&watch_app, &watch_tags, &watch_key, status, code);
                break;
            }
        });

        let sample_app = app.clone();
        let sample_running = self.running.clone();
        let sample_stats = self.stats.clone();
        let sample_configs = self.runtime_configs.clone();
        let sample_started = self.started_at.clone();
        let sample_limit = self.limit_stopped.clone();
        let sample_logs = self.logs.clone();
        let sample_tags = self.tags.clone();
        let sample_sampler = self.sampler.clone();
        let sample_key = key.clone();
        let sample_dir = server.clone();
        let sample_config = run_config.clone();
        let sample_pid = handle.lock().unwrap().id();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(1));
            if !sample_running.lock().unwrap().contains_key(&sample_key) {
                break;
            }
            let (cpu_percent, memory_mb) = sample_sampler.sample(sample_pid);
            let disk_bytes = directory_size(&sample_dir);
            if !sample_running.lock().unwrap().contains_key(&sample_key) {
                break;
            }
            let config = sample_configs
                .lock()
                .unwrap()
                .get(&sample_key)
                .cloned()
                .unwrap_or_else(|| sample_config.clone());
            let limited = sample_limit.lock().unwrap().contains(&sample_key);
            let uptime_sec = sample_started
                .lock()
                .unwrap()
                .get(&sample_key)
                .map(|started| started.elapsed().as_secs())
                .unwrap_or(0);
            let disk_limit_bytes = config.disk_limit_gb.map(|gb| u64::from(gb) * 1024 * 1024 * 1024);
            let stats = ServerStats {
                server_id: config.id.clone(),
                cpu_percent: round_one(cpu_percent),
                memory_mb: round_one(memory_mb),
                disk_bytes,
                uptime_sec,
                cpu_limit: config.cpu_limit,
                memory_limit_mb: config.memory_limit_mb,
                disk_limit_bytes,
                limit_stopped: limited.then_some(true),
            };
            sample_stats.lock().unwrap().insert(sample_key.clone(), stats.clone());
            if let Ok(value) = serde_json::to_value(&stats) {
                game::emit(&sample_app, "server:stats", value);
            }
            if let (Some(limit), Some(limit_bytes)) = (config.disk_limit_gb, disk_limit_bytes) {
                if disk_bytes > limit_bytes {
                    sample_limit.lock().unwrap().insert(sample_key.clone());
                    push_log(
                        &sample_app,
                        &sample_logs,
                        &sample_tags,
                        &sample_key,
                        format!("[server] диск превысил лимит {limit} ГиБ (занято {:.1} ГиБ) — сервер остановлен", disk_bytes as f64 / (1024.0 * 1024.0 * 1024.0)),
                    );
                    if let Some(handle) = sample_running.lock().unwrap().get(&sample_key).cloned() {
                        if let Ok(mut child) = handle.lock() {
                            let _ = child.kill();
                        }
                    }
                    break;
                }
            }
        });

        fs::write(server.join(STATE_FILE), serde_json::to_string(&info)?)?;
        emit_status(app, &self.tags, &key, "running", None);
        progress(app, &self.tags, &key, &format!("Сервер запущен на порту {}", start.port), Some(1.0), "done");
        Ok(LocalServerStatus { info, running: true, exit_code: None })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn server_properties_keep_unknown_keys_and_force_offline_mode() {
        let props = properties_with(
            "server-port=1234\nmotd=Old\nview-distance=10\n",
            &[("online-mode", "false"), ("server-port", "25565"), ("motd", "New")],
        );
        assert!(props.contains("view-distance=10"));
        assert!(props.contains("online-mode=false"));
        assert!(props.contains("server-port=25565"));
        assert!(props.contains("motd=New"));
        assert!(!props.contains("motd=Old"));
    }

    #[test]
    fn copies_the_world_recursively_and_leaves_the_source_alone() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("saves").join("world");
        let dst = dir.path().join("server").join("world");
        fs::create_dir_all(src.join("region")).unwrap();
        fs::write(src.join("level.dat"), b"level").unwrap();
        fs::write(src.join("region").join("r.0.0.mca"), b"chunk").unwrap();

        copy_tree(&src, &dst).unwrap();

        assert_eq!(fs::read(dst.join("level.dat")).unwrap(), b"level");
        assert_eq!(fs::read(dst.join("region").join("r.0.0.mca")).unwrap(), b"chunk");
        assert_eq!(fs::read(src.join("level.dat")).unwrap(), b"level");
    }

    #[test]
    fn sync_copies_instance_content_but_skips_world_caches_and_jars() {
        let dir = tempfile::tempdir().unwrap();
        let game = dir.path().join("instance").join(".minecraft");
        let server = dir.path().join("servers").join("one");
        fs::create_dir_all(game.join("mods")).unwrap();
        fs::create_dir_all(game.join("config")).unwrap();
        fs::create_dir_all(game.join("saves").join("world")).unwrap();
        fs::create_dir_all(game.join("logs")).unwrap();
        fs::write(game.join("mods").join("jei.jar"), b"mod").unwrap();
        fs::write(game.join("config").join("options.txt"), b"option").unwrap();
        fs::write(game.join("saves").join("world").join("level.dat"), b"level").unwrap();
        fs::write(game.join("logs").join("latest.log"), b"log").unwrap();
        fs::write(game.join("fabric-api.jar"), b"root jar").unwrap();
        fs::write(game.join("options.txt"), b"gui:0").unwrap();

        let manager = ServerManager::new(dir.path());
        // No app/event handle is needed when nothing is copied through a log-emitting path.
        manager.sync_instance_files(&game, &server).unwrap();

        assert_eq!(fs::read(server.join("mods").join("jei.jar")).unwrap(), b"mod");
        assert_eq!(fs::read(server.join("config").join("options.txt")).unwrap(), b"option");
        assert_eq!(fs::read(server.join("options.txt")).unwrap(), b"gui:0");
        assert!(!server.join("saves").exists());
        assert!(!server.join("logs").exists());
        assert!(!server.join("fabric-api.jar").exists());
    }

    #[cfg(unix)]
    #[test]
    fn sync_replaces_old_symlink_with_real_copy_and_recreates_instance_links() {
        let dir = tempfile::tempdir().unwrap();
        let game = dir.path().join(".minecraft");
        let server = dir.path().join("server");
        let outside = dir.path().join("outside");
        fs::create_dir_all(game.join("mods")).unwrap();
        fs::write(game.join("mods").join("mod.jar"), b"mod").unwrap();
        fs::create_dir_all(game.join("kubejs")).unwrap();
        fs::write(game.join("kubejs").join("script.js"), b"script").unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::create_dir_all(&server).unwrap();
        std::os::unix::fs::symlink(&outside, server.join("mods")).unwrap();

        let manager = ServerManager::new(dir.path());
        manager.sync_instance_files(&game, &server).unwrap();

        assert!(!fs::symlink_metadata(server.join("mods")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(server.join("mods").join("mod.jar")).unwrap(), b"mod");
        assert!(fs::read_dir(&outside).unwrap().next().is_none());

        // A symlink inside the instance is recreated, not dereferenced.
        let link_src = game.join("quests");
        std::os::unix::fs::symlink("kubejs", &link_src).unwrap();
        manager.sync_instance_files(&game, &server).unwrap();
        assert!(fs::symlink_metadata(server.join("quests")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(server.join("quests").join("script.js")).unwrap(), b"script");
    }

    #[test]
    fn process_keys_do_not_collide_between_legacy_and_persistent_servers() {
        assert_eq!(key_for(None, "my-pack"), "instance:my-pack");
        assert_eq!(key_for(Some("my-pack"), "other-pack"), "server:my-pack");
        assert_ne!(key_for(None, "my-pack"), key_for(Some("my-pack"), "my-pack"));
    }

    #[test]
    fn cpu_limits_use_the_whole_machine_budget() {
        assert_eq!(effective_cpu(100), core_count() as u32);
        assert_eq!(effective_cpu(1), 1);
        assert!(effective_cpu(50) <= core_count() as u32);
        assert_eq!((nice_for(100), nice_for(50), nice_for(20), nice_for(5)), (0, 5, 10, 15));
    }

    #[test]
    fn directory_size_ignores_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("data")).unwrap();
        fs::write(dir.path().join("data").join("file"), vec![0; 100]).unwrap();
        fs::write(dir.path().join("other"), vec![0; 50]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("other"), dir.path().join("link")).unwrap();
        assert_eq!(directory_size(dir.path()), 150);
    }

    #[test]
    fn stats_use_camel_case_and_optional_limit_flag() {
        let stats = ServerStats {
            server_id: "srv".into(), cpu_percent: 12.3, memory_mb: 1024.0, disk_bytes: 42,
            uptime_sec: 7, cpu_limit: Some(40), memory_limit_mb: None,
            disk_limit_bytes: Some(10 * 1024 * 1024 * 1024), limit_stopped: None,
        };
        let value = serde_json::to_value(&stats).unwrap();
        assert_eq!(value["serverId"], json!("srv"));
        assert_eq!(value["cpuPercent"], json!(12.3));
        assert_eq!(value["diskLimitBytes"], json!(10u64 * 1024 * 1024 * 1024));
        assert!(value.get("limitStopped").is_none());
        assert!(value.get("memoryLimitMb").unwrap().is_null());
    }

    #[test]
    fn optional_server_fields_are_omitted_not_null() {
        let info = LocalServerInfo {
            instance_id: "my-pack".into(),
            world: "world".into(),
            version: "1.21.1".into(),
            port: 25565,
            path: "/tmp/server".into(),
            jar: None,
            server_id: None,
            name: None,
            core: None,
            shared_world: None,
            created_at: None,
        };
        let status = serde_json::to_value(LocalServerStatus { info, running: false, exit_code: None }).unwrap();
        let object = status.as_object().unwrap();
        for key in ["jar", "serverId", "name", "core", "sharedWorld", "createdAt"] {
            assert!(!object.contains_key(key), "optional field {key} must not be emitted as null");
        }
        // exitCode is nullable in the shared contract, unlike the optional fields above.
        assert!(object["exitCode"].is_null());
        assert_eq!(object["instanceId"], "my-pack");
    }
}
