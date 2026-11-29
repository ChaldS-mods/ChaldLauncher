use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::stream::{self, StreamExt};
use sha1::{Digest, Sha1};
use sha2::Sha256;
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex as AsyncMutex;

use crate::errors::{AppError, AppResult};
use crate::net::net_request;
use crate::paths;

#[derive(Debug, Clone)]
pub struct DownloadSpec {
    pub url: String,
    pub dest: PathBuf,
    pub sha1: Option<String>,
    pub sha256: Option<String>,
    pub size: Option<u64>,
    pub purpose: String,
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn normalize_hash(value: &str, len: usize) -> Option<String> {
    let value = value.trim();
    if is_hex(value, len) {
        Some(value.to_ascii_lowercase())
    } else {
        None
    }
}

pub fn hash_file(path: &Path, algo: &str) -> AppResult<String> {
    let mut file = std::fs::File::open(path)?;
    let mut buffer = [0u8; 64 * 1024];
    if algo == "sha1" {
        let mut hasher = Sha1::new();
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(hex(&hasher.finalize()))
    } else {
        let mut hasher = Sha256::new();
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(hex(&hasher.finalize()))
    }
}

/// Marker written next to every file we download. It makes a truncated file with no size/hash in
/// its spec detectable on the next launch (the old code accepted any non-empty file as valid).
fn marker_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    path.with_file_name(format!("{name}.chald-sha1"))
}

fn write_marker(path: &Path, algo: &str, hash: &str, size: u64) -> AppResult<()> {
    // Write the marker atomically: a crash must never leave a half-written marker that
    // accidentally matches a truncated file.
    let target = marker_path(path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let staged = temp_path(&target);
    std::fs::write(&staged, format!("{algo} {hash} {size}\n")).map_err(|e| io_at(&staged, e))?;
    std::fs::rename(&staged, &target).map_err(|e| io_at(&target, e))
}

/// Checks that a jar/zip is really complete, not just a non-empty stub. The zip crate reads and
/// verifies every entry (including its CRC), so a truncated mod can never pass this check.
fn archive_is_complete(path: &Path) -> bool {
    let Ok(file) = std::fs::File::open(path) else { return false };
    let Ok(mut archive) = zip::ZipArchive::new(file) else { return false };
    for index in 0..archive.len() {
        let Ok(mut entry) = archive.by_index(index) else { return false };
        if entry.is_dir() {
            continue;
        }
        if std::io::copy(&mut entry, &mut std::io::sink()).is_err() {
            return false;
        }
    }
    true
}

/// True when the file exists and matches every check we know about.
pub fn is_file_valid(path: &Path, size: Option<u64>, sha1: Option<&str>, sha256: Option<&str>) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else { return false };
    if !metadata.is_file() || metadata.len() == 0 {
        return false;
    }
    if let Some(size) = size {
        if metadata.len() != size {
            return false;
        }
    }
    if let Some(expected) = sha1 {
        if hash_file(path, "sha1").ok().as_deref().map(|v| v.eq_ignore_ascii_case(expected)) != Some(true) {
            return false;
        }
    }
    if let Some(expected) = sha256 {
        if hash_file(path, "sha256").ok().as_deref().map(|v| v.eq_ignore_ascii_case(expected)) != Some(true) {
            return false;
        }
    }
    if sha1.is_none() && sha256.is_none() {
        // No checksum in the spec: trust our completion marker. A manually placed jar/zip is
        // accepted only when the archive itself is complete — a truncated mod must never count
        // as a valid file.
        if let Ok(text) = std::fs::read_to_string(marker_path(path)) {
            let mut parts = text.split_whitespace();
            let (Some(algo), Some(hash), Some(recorded_size)) = (parts.next(), parts.next(), parts.next()) else {
                return false;
            };
            let Ok(recorded_size) = recorded_size.parse::<u64>() else { return false };
            if recorded_size != metadata.len() {
                return false;
            }
            let expected_len = if algo == "sha1" { 40 } else if algo == "sha256" { 64 } else { return false };
            if !is_hex(hash, expected_len) {
                return false;
            }
            return hash_file(path, algo).ok().as_deref() == Some(hash);
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
        if name.ends_with(".jar") || name.ends_with(".zip") || name.ends_with(".mrpack") {
            return archive_is_complete(path);
        }
    }
    true
}

fn temp_path(dest: &Path) -> PathBuf {
    let mut name = dest
        .file_name()
        .map(|name| name.to_os_string())
        .unwrap_or_default();
    static NONCE: AtomicU64 = AtomicU64::new(0);
    let nonce = NONCE.fetch_add(1, Ordering::Relaxed);
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    name.push(format!(".{stamp}-{nonce}.part"));
    dest.with_file_name(name)
}

// ---------------------------------------------------------------------------------------------
// Content cache.
//
// Files are stored by their real checksum under `<data>/cache/files/<algo>/<aa>/<hash>`. Every
// instance gets a hard link (or a copy on filesystems without links), so a mod downloaded once is
// never fetched again. URLs without a checksum get an alias file with the checksum we computed
// while streaming, which also protects partially downloaded files from being reused.
// ---------------------------------------------------------------------------------------------

/// Runtime download options. The launcher applies its settings here at startup and after every
/// `settings:set`, so the UI controls all download paths without changing their call sites.
struct DownloadOptions {
    threads: AtomicUsize,
    cache: AtomicBool,
}

/// Whether a particular download may use the shared content cache. Modpack files are always
/// `Never`: a pack update must fetch the real file instead of a stale URL alias, and the user
/// should see the files being downloaded in the details panel.
#[derive(Clone, Copy, PartialEq)]
enum CacheMode {
    Global,
    Never,
}

fn download_options() -> &'static DownloadOptions {
    static OPTIONS: OnceLock<DownloadOptions> = OnceLock::new();
    OPTIONS.get_or_init(|| DownloadOptions {
        threads: AtomicUsize::new(
            std::env::var("CHALD_DOWNLOAD_THREADS")
                .ok()
                .and_then(|value| value.parse::<usize>().ok())
                .filter(|value| (1..=32).contains(value))
                .unwrap_or(16),
        ),
        cache: AtomicBool::new(true),
    })
}

/// Applies the `downloadThreads` / `downloadCache` settings.
pub fn set_download_options(threads: usize, cache: bool) {
    let options = download_options();
    options.threads.store(threads.clamp(1, 32), Ordering::SeqCst);
    options.cache.store(cache, Ordering::SeqCst);
}

pub fn cache_enabled() -> bool {
    download_options().cache.load(Ordering::SeqCst)
}

fn cache_root() -> PathBuf {
    paths::data_dir().join("cache").join("files")
}

fn cache_file_path(cache: &Path, algo: &str, hash: &str) -> PathBuf {
    cache.join(algo).join(&hash[..2].to_ascii_lowercase()).join(hash)
}

fn url_key(url: &str) -> String {
    let digest = <Sha256 as sha2::Digest>::digest(url.as_bytes());
    hex(&digest)
}

fn url_alias_path(cache: &Path, url: &str) -> PathBuf {
    let key = url_key(url);
    cache.join("urls").join(&key[..2]).join(&key)
}

fn read_alias(path: &Path) -> Option<(String, String, u64)> {
    let text = std::fs::read_to_string(path).ok()?;
    let mut parts = text.split_whitespace();
    let algo = parts.next()?.to_ascii_lowercase();
    let hash = normalize_hash(parts.next()?, if algo == "sha256" { 64 } else { 40 })?;
    let size = parts.next()?.parse::<u64>().ok()?;
    if algo != "sha1" && algo != "sha256" {
        return None;
    }
    Some((algo, hash, size))
}

fn write_alias(path: &Path, algo: &str, hash: &str, size: u64) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, format!("{algo} {hash} {size}\n"))?;
    Ok(())
}

/// Hash we can verify the download against, either from the spec or from a previous download of
/// the same URL.
fn expected_hash(spec: &DownloadSpec, alias: &Path) -> Option<(String, String)> {
    if let Some(hash) = spec.sha256.as_deref().and_then(|h| normalize_hash(h, 64)) {
        return Some(("sha256".to_string(), hash));
    }
    if let Some(hash) = spec.sha1.as_deref().and_then(|h| normalize_hash(h, 40)) {
        return Some(("sha1".to_string(), hash));
    }
    read_alias(alias).and_then(|(algo, hash, size)| {
        if spec.size.map_or(true, |expected| expected == size) {
            Some((algo, hash))
        } else {
            None
        }
    })
}

fn cache_is_valid(cache_file: &Path, spec: &DownloadSpec, algo: &str, hash: &str) -> bool {
    if algo == "sha256" {
        is_file_valid(cache_file, spec.size, spec.sha1.as_deref(), Some(hash))
    } else {
        is_file_valid(cache_file, spec.size, Some(hash), spec.sha256.as_deref())
    }
}

static CACHE_LOCKS: OnceLock<Mutex<HashMap<String, Arc<AsyncMutex<()>>>>> = OnceLock::new();

async fn cache_lock(key: &str) -> Arc<AsyncMutex<()>> {
    let locks = CACHE_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let lock = locks.lock().unwrap().entry(key.to_string()).or_insert_with(|| Arc::new(AsyncMutex::new(()))).clone();
    lock
}

/// Puts `source` at `dest` through a staged file in the same directory. A crash or a failed copy
/// can therefore never leave a truncated jar at the final path.
async fn materialize(source: &Path, dest: &Path) -> AppResult<()> {
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| io_at(parent, e))?;
    }
    let staged = temp_path(dest);
    let result = async {
        if tokio::fs::hard_link(source, &staged).await.is_err() {
            tokio::fs::copy(source, &staged).await.map_err(|e| io_at(&staged, e))?;
            tokio::fs::File::open(&staged).await.map_err(|e| io_at(&staged, e))?.sync_all().await?;
        }
        tokio::fs::rename(&staged, dest).await.map_err(|e| io_at(dest, e))?;
        Ok::<(), AppError>(())
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&staged).await;
    }
    result
}

/// Final sanity check for a freshly installed modpack: every jar in `mods/` must be a complete
/// archive, and no `.part` file may be left there. Overrides are extracted after the downloads,
/// so without this check an override could silently replace a mod with incomplete bytes.
fn verify_mods_entry(path: &Path, name: &str) -> AppResult<()> {
    if name.ends_with(".part") || name.ends_with(".tmp") {
        return Err(AppError::new("INCOMPLETE_FILE", format!("Недокачанный файл: {name}")));
    }
    let lower = name.to_ascii_lowercase();
    if (lower.ends_with(".jar") || lower.ends_with(".zip") || lower.ends_with(".mrpack"))
        && path.is_file()
        && !archive_is_complete(path)
    {
        return Err(AppError::new("INCOMPLETE_FILE", format!("Мод повреждён или не докачан: {name}")));
    }
    Ok(())
}

#[allow(dead_code)]
pub fn verify_mods_dir(game_dir: &Path) -> AppResult<()> {
    let mods = game_dir.join("mods");
    let Ok(entries) = std::fs::read_dir(&mods) else { return Ok(()) };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        verify_mods_entry(&path, &name)?;
    }
    Ok(())
}

/// Same check for the details panel: every archive is validated in parallel with `check_concurrency`
/// workers, and the progress is reported as a separate verification stage.
pub async fn verify_mods_dir_async(game_dir: &Path) -> AppResult<()> {
    let mods = game_dir.join("mods");
    let Ok(entries) = std::fs::read_dir(&mods) else { return Ok(()) };
    let files: Vec<(PathBuf, String)> = entries
        .flatten()
        .map(|entry| (entry.path(), entry.file_name().to_string_lossy().into_owned()))
        .collect();
    if files.is_empty() {
        return Ok(());
    }
    let tracker = current_tracker();
    if let Some(tracker) = &tracker {
        tracker.begin_check_batch(files.len() as u64);
    }
    let tasks = files.into_iter().enumerate().map(|(i, (path, name))| {
        let tracker = tracker.clone();
        async move {
            let spec = DownloadSpec {
                url: String::new(),
                dest: path.clone(),
                sha1: None,
                sha256: None,
                size: std::fs::metadata(&path).ok().map(|m| m.len()),
                purpose: "Проверка файла".to_string(),
            };
            let id = tracker.as_ref().map(|tracker| tracker.begin_check(&spec));
            let result = tokio::task::spawn_blocking(move || verify_mods_entry(&path, &name))
                .await
                .unwrap_or_else(|_| Err(AppError::new("INCOMPLETE_FILE", "Проверка прервана")));
            if let (Some(tracker), Some(id)) = (tracker, id) {
                tracker.finish_check(id);
            }
            (i, result)
        }
    });
    let mut stream = stream::iter(tasks).buffer_unordered(check_concurrency());
    let mut results = Vec::new();
    while let Some((i, result)) = stream.next().await {
        results.push((i, result));
    }
    results.sort_by_key(|(i, _)| *i);
    if let Some(tracker) = &tracker {
        tracker.end_check_batch();
    }
    for (_, result) in results {
        result?;
    }
    Ok(())
}

/// Checks a whole batch in parallel and returns the damaged files in their original order.
/// The details panel sees this as a separate «проверка» stage with its own progress and threads.
async fn invalid_specs(specs: &[DownloadSpec]) -> Vec<DownloadSpec> {
    if specs.is_empty() {
        return Vec::new();
    }
    let tracker = current_tracker();
    if let Some(tracker) = &tracker {
        tracker.begin_check_batch(specs.len() as u64);
    }
    let tasks = specs.iter().cloned().enumerate().map(|(i, spec)| {
        let tracker = tracker.clone();
        async move {
            let id = tracker.as_ref().map(|tracker| tracker.begin_check(&spec));
            let check = spec.clone();
            let valid = tokio::task::spawn_blocking(move || {
                is_file_valid(&check.dest, check.size, check.sha1.as_deref(), check.sha256.as_deref())
            })
            .await
            .unwrap_or(false);
            if let (Some(tracker), Some(id)) = (tracker, id) {
                tracker.finish_check(id);
            }
            (i, spec, valid)
        }
    });
    let mut stream = stream::iter(tasks).buffer_unordered(check_concurrency());
    let mut broken = Vec::new();
    while let Some((i, spec, valid)) = stream.next().await {
        if !valid {
            broken.push((i, spec));
        }
    }
    broken.sort_by_key(|(i, _)| *i);
    if let Some(tracker) = &tracker {
        tracker.end_check_batch();
    }
    broken.into_iter().map(|(_, spec)| spec).collect()
}

/// Re-downloads anything that is missing or damaged after all other pack files were extracted.
pub async fn repair_files(specs: &[DownloadSpec]) -> AppResult<()> {
    repair_files_mode(specs, CacheMode::Global).await
}

/// Same check for modpack files, which must never come from the shared cache.
pub async fn repair_files_uncached(specs: &[DownloadSpec]) -> AppResult<()> {
    repair_files_mode(specs, CacheMode::Never).await
}

async fn repair_files_mode(specs: &[DownloadSpec], mode: CacheMode) -> AppResult<()> {
    let items: Vec<(Vec<String>, DownloadSpec)> = specs.iter()
        .map(|spec| (vec![spec.url.clone()], spec.clone()))
        .collect();
    repair_items_mode(items, mode).await
}

/// Same repair with alternate mirrors for each file. Used for modpack files: the first URL may be
/// a dead mirror even though another one worked during the initial download.
pub async fn repair_files_uncached_urls(items: Vec<(Vec<String>, DownloadSpec)>) -> AppResult<()> {
    repair_items_mode(items, CacheMode::Never).await
}

async fn repair_items_mode(items: Vec<(Vec<String>, DownloadSpec)>, mode: CacheMode) -> AppResult<()> {
    let specs: Vec<DownloadSpec> = items.iter().map(|(_, spec)| spec.clone()).collect();
    let mut broken = invalid_specs(&specs).await;
    if broken.is_empty() {
        return Ok(());
    }
    // Never delete an existing file before we know we can replace it. Downloads are staged in a
    // temp file and moved into place only after the checksum passes, so a failed re-download must
    // leave the player's files exactly as they were instead of wiping the whole pack.
    let mut attempts = 0;
    loop {
        let broken_dest: HashSet<PathBuf> = broken.iter().map(|spec| spec.dest.clone()).collect();
        let retry: Vec<_> = items.iter()
            .filter(|(_, spec)| broken_dest.contains(&spec.dest))
            .cloned()
            .collect();
        // Individual failures are reported by the validation pass below; do not abort the whole
        // batch on the first dead mirror.
        let _ = download_pool(retry, |(urls, spec)| async move {
            for url in urls {
                let mut attempt = spec.clone();
                attempt.url = url;
                if download_file_inner(&attempt, None, mode, |_| {}).await.is_ok() {
                    return Ok(());
                }
            }
            Ok(())
        }).await;
        broken = invalid_specs(&specs).await;
        if broken.is_empty() {
            return Ok(());
        }
        attempts += 1;
        if attempts >= 2 {
            let names: Vec<String> = broken.iter()
                .take(5)
                .map(|spec| spec.dest.file_name().unwrap_or_default().to_string_lossy().into_owned())
                .collect();
            let mut message = format!("Не удалось докачать {} файл(ов) сборки", broken.len());
            if !names.is_empty() {
                message.push_str(&format!(": {}", names.join(", ")));
            }
            message.push_str(". Файлы на диске сохранены");
            return Err(AppError::new("INCOMPLETE_FILE", message));
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Per-file progress ("Подробнее" panel).
//
// An operation (install, modpack, ...) wraps its work in `with_tracker`. While that future runs,
// every `download_file` call reports itself to the tracker through a task-local, so the existing
// call sites do not change. The tracker emits throttled `op:files` events.
// ---------------------------------------------------------------------------------------------

const EMIT_EVERY: Duration = Duration::from_millis(150);
const MAX_ACTIVE_SENT: usize = 24;
const RECENT_TTL: Duration = Duration::from_secs(8);
const MAX_RECENT: usize = 16;

struct ActiveFile {
    id: u64,
    name: String,
    purpose: String,
    /// Bytes that were already in the `.part` file when this download started. A retry only
    /// rolls back the bytes of the failed attempt, never this baseline.
    baseline: u64,
    done: u64,
    total: Option<u64>,
    /// true while the file is being hashed/validated instead of downloaded.
    checking: bool,
}

/// A file that has just finished (or came from the cache). Kept for a few seconds so the details
/// panel still shows which mods were processed, even when every file was an instant cache hit.
struct RecentFile {
    id: u64,
    name: String,
    purpose: String,
    size: u64,
    at: Instant,
}

/// Keeps the file path in I/O errors so a remaining «os error 2» tells us which directory is gone.
fn io_at(path: &Path, error: std::io::Error) -> AppError {
    AppError::new("IO", format!("{}: {}", path.display(), error))
}

fn spec_name(spec: &DownloadSpec) -> String {
    spec.dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| spec.url.clone())
}

struct TrackerInner {
    next_id: u64,
    active: Vec<ActiveFile>,
    /// Current stage: `download` while fetching files, `check` while validating them.
    phase: &'static str,
    check_done: u64,
    check_total: u64,
    files_done: u64,
    files_total: u64,
    bytes_done: u64,
    bytes_total: u64,
    /// `expect` was called without sizes (CurseForge modpack): fill `bytes_total` as files start.
    bytes_unknown: bool,
    /// files already counted in `files_total` by `expect` and not yet started
    expected_left: u64,
    /// recently completed files, shown as finished rows in the details panel
    recent: Vec<RecentFile>,
    /// Average speed for the whole operation (bytes done / elapsed), not a short burst.
    speed: f64,
    started_at: Instant,
    last_emit: Instant,
}

pub struct FileTracker {
    app: tauri::AppHandle,
    op_id: String,
    kind: String,
    instance_id: Option<String>,
    inner: Mutex<TrackerInner>,
}

tokio::task_local! {
    static TRACKER: Arc<FileTracker>;
}

impl FileTracker {
    fn new(app: &tauri::AppHandle, op_id: &str, kind: &str, instance_id: Option<&str>) -> Self {
        let now = Instant::now();
        Self {
            app: app.clone(),
            op_id: op_id.to_string(),
            kind: kind.to_string(),
            instance_id: instance_id.map(str::to_string),
            inner: Mutex::new(TrackerInner {
                next_id: 1,
                active: Vec::new(),
                phase: "download",
                check_done: 0,
                check_total: 0,
                files_done: 0,
                files_total: 0,
                bytes_done: 0,
                bytes_total: 0,
                bytes_unknown: false,
                expected_left: 0,
                recent: Vec::new(),
                speed: 0.0,
                started_at: now,
                last_emit: now - EMIT_EVERY,
            }),
        }
    }

    /// Announces a batch of files before they start, so the totals are known up front.
    pub fn expect(&self, files: u64, bytes: u64) {
        let mut inner = self.inner.lock().unwrap();
        inner.files_total += files;
        inner.expected_left += files;
        if bytes == 0 && files > 0 {
            // Sizes are discovered per file (CurseForge modpack), not up front.
            inner.bytes_unknown = true;
        } else {
            inner.bytes_total += bytes;
        }
        self.emit_locked(&mut inner, true);
    }

    fn begin(&self, spec: &DownloadSpec, baseline: u64) -> u64 {
        let mut inner = self.inner.lock().unwrap();
        if inner.expected_left > 0 {
            inner.expected_left -= 1;
            if inner.bytes_unknown {
                inner.bytes_total += spec.size.unwrap_or(0);
            }
        } else {
            inner.files_total += 1;
            inner.bytes_total += spec.size.unwrap_or(0);
        }
        let id = inner.next_id;
        inner.next_id += 1;
        inner.active.push(ActiveFile {
            id,
            name: spec_name(spec),
            purpose: spec.purpose.clone(),
            baseline,
            done: baseline,
            total: spec.size,
            checking: false,
        });
        // Force the update: tiny files can finish before the next throttled tick, and then the
        // panel would never show which file was being downloaded.
        self.emit_locked(&mut inner, true);
        id
    }

    /// A file that was already on disk (or in the cache): it still appears as a finished row for a
    /// few seconds so the user can see which mods were handled.
    fn skipped(&self, spec: &DownloadSpec, size: u64) {
        let mut inner = self.inner.lock().unwrap();
        if inner.expected_left > 0 {
            inner.expected_left -= 1;
            if inner.bytes_unknown {
                inner.bytes_total += size;
            }
        } else {
            inner.files_total += 1;
            inner.bytes_total += size;
        }
        inner.files_done += 1;
        inner.bytes_done += size;
        let id = inner.next_id;
        inner.next_id += 1;
        inner.recent.push(RecentFile {
            id,
            name: spec_name(spec),
            purpose: spec.purpose.clone(),
            size,
            at: Instant::now(),
        });
        if inner.recent.len() > MAX_RECENT {
            inner.recent.remove(0);
        }
        self.emit_locked(&mut inner, true);
    }

    /// Starts the validation stage: the details panel switches from «скачивается» to «проверяется».
    fn begin_check_batch(&self, files: u64) {
        let mut inner = self.inner.lock().unwrap();
        inner.phase = "check";
        inner.check_done = 0;
        inner.check_total = files;
        inner.active.clear();
        self.emit_locked(&mut inner, true);
    }

    fn end_check_batch(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.phase = "download";
        inner.check_done = inner.check_total;
        inner.active.clear();
        self.emit_locked(&mut inner, true);
    }

    fn begin_check(&self, spec: &DownloadSpec) -> u64 {
        let mut inner = self.inner.lock().unwrap();
        let id = inner.next_id;
        inner.next_id += 1;
        inner.active.push(ActiveFile {
            id,
            name: spec_name(spec),
            purpose: "Проверка файла".to_string(),
            baseline: 0,
            done: 0,
            total: spec.size,
            checking: true,
        });
        self.emit_locked(&mut inner, true);
        id
    }

    fn finish_check(&self, id: u64) {
        let mut inner = self.inner.lock().unwrap();
        inner.active.retain(|file| file.id != id);
        inner.check_done += 1;
        self.emit_locked(&mut inner, false);
    }

    fn add_bytes(&self, id: u64, bytes: u64) {
        let mut inner = self.inner.lock().unwrap();
        inner.bytes_done += bytes;
        if let Some(file) = inner.active.iter_mut().find(|f| f.id == id) {
            file.done += bytes;
            if file.total.map_or(false, |t| file.done > t) {
                file.total = Some(file.done);
            }
        }
        self.emit_locked(&mut inner, false);
    }

    /// A retry starts over: return the bytes written by the failed attempt but keep the resumed
    /// prefix counted, so the details panel never jumps backwards to zero.
    fn reset(&self, id: u64) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(position) = inner.active.iter().position(|f| f.id == id) {
            let rollback = {
                let file = &mut inner.active[position];
                let rollback = file.done.saturating_sub(file.baseline);
                file.done = file.baseline;
                rollback
            };
            inner.bytes_done = inner.bytes_done.saturating_sub(rollback);
        }
    }

    fn finish(&self, id: u64, ok: bool) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(position) = inner.active.iter().position(|f| f.id == id) {
            let file = inner.active.remove(position);
            let size = file.done;
            if ok {
                inner.files_done += 1;
                // a file of unknown size: bring the byte total in line with what really came
                if file.total.is_none() {
                    inner.bytes_total += size;
                }
                inner.recent.push(RecentFile {
                    id: file.id,
                    name: file.name,
                    purpose: file.purpose,
                    size,
                    at: Instant::now(),
                });
                if inner.recent.len() > MAX_RECENT {
                    inner.recent.remove(0);
                }
            } else {
                // a failed download will be retried or abort the operation: take its bytes back
                inner.bytes_done = inner.bytes_done.saturating_sub(size);
            }
        }
        self.emit_locked(&mut inner, true);
    }

    fn flush(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.active.clear();
        inner.recent.clear();
        self.emit_locked(&mut inner, true);
    }

    fn emit_locked(&self, inner: &mut TrackerInner, force: bool) {
        let now = Instant::now();
        if !force && now.duration_since(inner.last_emit) < EMIT_EVERY {
            return;
        }
        // Average speed over the whole operation. A short-window EMA jumps between the parallel
        // files and makes the ETA stick at «1 s»; the overall average is stable and honest.
        let elapsed = now.duration_since(inner.started_at).as_secs_f64();
        inner.speed = if elapsed >= 0.4 {
            inner.bytes_done as f64 / elapsed
        } else {
            0.0
        };
        // CurseForge knows the file count but not the sizes up front. Estimate the files that have
        // not started yet from the average size of the ones already finished.
        let files_started = inner.files_done + inner.active.len() as u64;
        let unstarted = inner.files_total.saturating_sub(files_started);
        let avg_per_file = if inner.files_done > 0 {
            inner.bytes_done as f64 / inner.files_done as f64
        } else {
            0.0
        };
        let estimated_total = if inner.bytes_unknown {
            inner.bytes_total as f64 + unstarted as f64 * avg_per_file
        } else {
            inner.bytes_total as f64
        };
        let estimated_total = estimated_total.max(inner.bytes_done as f64);
        let remaining = estimated_total - inner.bytes_done as f64;
        let eta = if inner.speed > 0.0 && remaining > 0.0 {
            Some(remaining / inner.speed)
        } else {
            None
        };
        inner.last_emit = now;
        let mut active: Vec<serde_json::Value> = inner
            .active
            .iter()
            .take(MAX_ACTIVE_SENT)
            .map(|f| {
                serde_json::json!({
                    "id": f.id,
                    "name": f.name,
                    "purpose": f.purpose,
                    "done": f.done,
                    "total": f.total,
                    "complete": false,
                    "checking": f.checking,
                })
            })
            .collect();
        let room = MAX_ACTIVE_SENT.saturating_sub(active.len());
        if room > 0 {
            for file in inner
                .recent
                .iter()
                .rev()
                .filter(|f| now.duration_since(f.at) < RECENT_TTL)
                .take(room)
            {
                active.push(serde_json::json!({
                    "id": file.id,
                    "name": file.name,
                    "purpose": file.purpose,
                    "done": file.size,
                    "total": Some(file.size),
                    "complete": true,
                    "checking": false,
                }));
            }
        }
        crate::game::emit(
            &self.app,
            "op:files",
            serde_json::json!({
                "opId": self.op_id,
                "kind": self.kind,
                "instanceId": self.instance_id,
                "phase": inner.phase,
                "checkDone": inner.check_done,
                "checkTotal": inner.check_total,
                "checkLeft": inner.check_total.saturating_sub(inner.check_done),
                "threads": if inner.phase == "check" { check_concurrency() } else { download_concurrency() },
                "filesDone": inner.files_done,
                "filesTotal": inner.files_total,
                "filesLeft": inner.files_total.saturating_sub(inner.files_done),
                "bytesDone": inner.bytes_done,
                "bytesTotal": estimated_total as u64,
                "speed": inner.speed,
                "etaSeconds": eta,
                "elapsedSeconds": elapsed,
                "active": active,
            }),
        );
    }
}

/// Runs `fut` with per-file progress reporting for the operation `op_id`.
pub async fn with_tracker<F, T>(
    app: &tauri::AppHandle,
    op_id: &str,
    kind: &str,
    instance_id: Option<&str>,
    fut: F,
) -> T
where
    F: std::future::Future<Output = T>,
{
    let tracker = Arc::new(FileTracker::new(app, op_id, kind, instance_id));
    let result = TRACKER.scope(tracker.clone(), fut).await;
    tracker.flush();
    result
}

/// Tells the current tracker (if any) about a batch of files that is about to be downloaded.
pub fn expect_files(files: u64, bytes: u64) {
    let _ = TRACKER.try_with(|tracker| tracker.expect(files, bytes));
}

fn current_tracker() -> Option<Arc<FileTracker>> {
    TRACKER.try_with(|tracker| tracker.clone()).ok()
}

struct Downloaded {
    size: u64,
    sha1: String,
    sha256: String,
}

fn retryable(error: &AppError) -> bool {
    match error.code.as_str() {
        "NET_FAILED" | "NETWORK" | "DOWNLOAD_SIZE" | "DOWNLOAD_HASH" => true,
        "HTTP_ERROR" => {
            let msg = &error.message;
            msg.starts_with("HTTP 5") || msg.starts_with("HTTP 408") || msg.starts_with("HTTP 429")
        }
        _ => false,
    }
}

/// Hashes the bytes already present in a partial temp file before resuming a download.
fn hash_prefix(path: &Path, sha1_hasher: &mut Sha1, sha256_hasher: &mut Sha256) -> AppResult<()> {
    let mut file = std::fs::File::open(path)?;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        sha1_hasher.update(&buffer[..read]);
        sha256_hasher.update(&buffer[..read]);
    }
    Ok(())
}

async fn stream_download(
    spec: &DownloadSpec,
    temp: &Path,
    on_bytes: &mut impl FnMut(u64),
) -> AppResult<Downloaded> {
    // A parallel install can remove and recreate the target folder while a file is being written.
    // Recreate the parent here as well, so File::create never fails with «os error 2».
    if let Some(parent) = temp.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| io_at(parent, e))?;
    }
    // A broken connection should continue from the bytes we already have instead of throwing
    // them away. Servers that ignore Range get a normal full download.
    let mut resume_from = tokio::fs::metadata(temp)
        .await
        .ok()
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
        .unwrap_or(0);
    if spec.size.map_or(true, |size| resume_from >= size) {
        resume_from = 0;
    }
    let range = (resume_from > 0).then(|| format!("bytes={resume_from}-"));
    let crate::net::NetResponse { mut response, url } = match &range {
        Some(range) => crate::net::net_request_with(&spec.url, &spec.purpose, &[("Range", range.as_str())]).await?,
        None => net_request(&spec.url, &spec.purpose).await?,
    };
    if !response.status().is_success() {
        let status = response.status().as_u16();
        return Err(AppError::new("HTTP_ERROR", format!("HTTP {status} от {}", url.host_str().unwrap_or(""))));
    }
    let partial = response.status().as_u16() == 206 && resume_from > 0;
    if !partial {
        resume_from = 0;
    }
    if let Some(expected) = spec.size {
        if let Some(length) = response.content_length() {
            let expected_length = if partial { expected.saturating_sub(resume_from) } else { expected };
            if length != expected_length {
                return Err(AppError::new(
                    "DOWNLOAD_SIZE",
                    format!("Неверный размер файла: ожидался {expected}, сервер отдаёт {length}"),
                ));
            }
        }
    }

    let mut sha1_hasher = Sha1::new();
    let mut sha256_hasher = Sha256::new();
    if partial {
        hash_prefix(temp, &mut sha1_hasher, &mut sha256_hasher)
            .map_err(|e| AppError::new("IO", format!("{}: {}", temp.display(), e.message)))?;
    }
    let mut file = if partial {
        tokio::fs::OpenOptions::new().append(true).open(temp).await.map_err(|e| io_at(temp, e))?
    } else {
        tokio::fs::File::create(temp).await.map_err(|e| io_at(temp, e))?
    };
    let mut written: u64 = resume_from;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| AppError::new("NET_FAILED", format!("Соединение прервано: {e}")))?
    {
        written += chunk.len() as u64;
        if let Some(size) = spec.size {
            if written > size {
                return Err(AppError::new("DOWNLOAD_SIZE", "Файл больше заявленного размера"));
            }
        }
        sha1_hasher.update(&chunk);
        sha256_hasher.update(&chunk);
        file.write_all(&chunk).await?;
        on_bytes(chunk.len() as u64);
    }
    file.flush().await?;
    drop(file);

    if let Some(size) = spec.size {
        if written != size {
            return Err(AppError::new("DOWNLOAD_SIZE", "Файл скачался не полностью"));
        }
    }
    let sha1 = hex(&sha1_hasher.finalize());
    let sha256 = hex(&sha256_hasher.finalize());
    if let Some(expected) = &spec.sha1 {
        if !sha1.eq_ignore_ascii_case(expected) {
            return Err(AppError::new("DOWNLOAD_HASH", "Файл повреждён (SHA-1 не совпал)"));
        }
    }
    if let Some(expected) = &spec.sha256 {
        if !sha256.eq_ignore_ascii_case(expected) {
            return Err(AppError::new("DOWNLOAD_HASH", "Файл повреждён (SHA-256 не совпал)"));
        }
    }
    Ok(Downloaded { size: written, sha1, sha256 })
}

async fn fetch(
    spec: &DownloadSpec,
    temp: &Path,
    on_bytes: &mut impl FnMut(u64),
    on_retry: &mut impl FnMut(),
) -> AppResult<Downloaded> {
    let mut last_error = None;
    for attempt in 0..=3 {
        match stream_download(spec, temp, on_bytes).await {
            Ok(downloaded) => return Ok(downloaded),
            Err(error) => {
                // A complete file with the wrong hash/size can never be fixed by resuming.
                if matches!(error.code.as_str(), "DOWNLOAD_HASH" | "DOWNLOAD_SIZE") {
                    let _ = tokio::fs::remove_file(temp).await;
                }
                let can_retry = retryable(&error);
                if !can_retry || attempt == 3 {
                    let _ = tokio::fs::remove_file(temp).await;
                }
                last_error = Some(error);
                if !can_retry || attempt == 3 {
                    break;
                }
                on_retry();
                tokio::time::sleep(Duration::from_millis(250 * 2_u64.pow(attempt))).await;
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AppError::new("DOWNLOAD_FAILED", "Не удалось скачать файл")))
}

pub async fn download_file(spec: &DownloadSpec, on_bytes: impl FnMut(u64)) -> AppResult<()> {
    download_file_inner(spec, None, CacheMode::Global, on_bytes).await
}

/// Modpack files bypass the cache: an updated pack must not reuse a stale URL alias, and the
/// files should really be downloaded so the details panel can show them.
pub async fn download_file_uncached(spec: &DownloadSpec, on_bytes: impl FnMut(u64)) -> AppResult<()> {
    download_file_inner(spec, None, CacheMode::Never, on_bytes).await
}

/// Same as `download_file`, but with an explicit cache root (used by tests).
#[cfg(test)]
async fn download_file_with_cache(
    spec: &DownloadSpec,
    cache_override: Option<&Path>,
    on_bytes: impl FnMut(u64),
) -> AppResult<()> {
    download_file_inner(spec, cache_override, CacheMode::Global, on_bytes).await
}

async fn download_file_inner(
    spec: &DownloadSpec,
    cache_override: Option<&Path>,
    mode: CacheMode,
    mut on_bytes: impl FnMut(u64),
) -> AppResult<()> {
    let tracker = current_tracker();
    if is_file_valid(&spec.dest, spec.size, spec.sha1.as_deref(), spec.sha256.as_deref()) {
        if let Ok(metadata) = std::fs::metadata(&spec.dest) {
            on_bytes(metadata.len());
            if let Some(tracker) = &tracker {
                tracker.skipped(spec, metadata.len());
            }
        }
        return Ok(());
    }

    // The setting can turn caching off; an explicit cache root in tests always enables it.
    let use_cache = cache_override.is_some() || (mode == CacheMode::Global && cache_enabled());
    let cache = cache_override.map(PathBuf::from).unwrap_or_else(cache_root);
    let alias = url_alias_path(&cache, &spec.url);
    let expected = if use_cache { expected_hash(spec, &alias) } else { None };
    let lock_key = expected
        .as_ref()
        .map(|(algo, hash)| cache_file_path(&cache, algo, hash).to_string_lossy().into_owned())
        .unwrap_or_else(|| alias.to_string_lossy().into_owned());
    let lock = cache_lock(&lock_key).await;
    let _guard = lock.lock().await;

    // Another instance may have filled the cache while we were waiting for the lock.
    if is_file_valid(&spec.dest, spec.size, spec.sha1.as_deref(), spec.sha256.as_deref()) {
        if let Ok(metadata) = std::fs::metadata(&spec.dest) {
            on_bytes(metadata.len());
            if let Some(tracker) = &tracker {
                tracker.skipped(spec, metadata.len());
            }
        }
        return Ok(());
    }
    if let Some((algo, hash)) = &expected {
        let cached = cache_file_path(&cache, algo, hash);
        if cache_is_valid(&cached, spec, algo, hash) {
            let size = std::fs::metadata(&cached)?.len();
            materialize(&cached, &spec.dest).await?;
            write_marker(&spec.dest, algo, hash, size)?;
            on_bytes(size);
            if let Some(tracker) = &tracker {
                tracker.skipped(spec, size);
            }
            return Ok(());
        }
    }

    let tmp_dir = cache.join("tmp");
    tokio::fs::create_dir_all(&tmp_dir).await?;
    let temp = tmp_dir.join(temp_path(&spec.dest));
    // Bytes left in a `.part` file from an earlier run belong to this file too; count them once,
    // here, instead of once per retry attempt inside `stream_download`.
    let resume_initial = tokio::fs::metadata(&temp)
        .await
        .ok()
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
        .filter(|len| spec.size.map_or(true, |size| *len < size))
        .unwrap_or(0);
    let file_id = tracker.as_ref().map(|tracker| tracker.begin(spec, resume_initial));
    let result = {
        let mut forward = |bytes: u64| {
            if let (Some(tracker), Some(id)) = (&tracker, file_id) {
                tracker.add_bytes(id, bytes);
            }
            on_bytes(bytes);
        };
        let mut retry = || {
            if let (Some(tracker), Some(id)) = (&tracker, file_id) {
                tracker.reset(id);
            }
        };
        if resume_initial > 0 {
            forward(resume_initial);
        }
        fetch(spec, &temp, &mut forward, &mut retry).await
    };

    match result {
        Ok(downloaded) => {
            if let (Some(tracker), Some(id)) = (&tracker, file_id) {
                tracker.finish(id, true);
            }
            // A URL alias can point to an older release of the same file. Never store new bytes
            // under a hash that does not belong to them.
            let hash_matches = expected.as_ref().map(|(algo, hash)| {
                let actual = if algo == "sha256" { &downloaded.sha256 } else { &downloaded.sha1 };
                actual.eq_ignore_ascii_case(hash)
            }).unwrap_or(false);
            if expected.is_some() && !hash_matches && read_alias(&alias).is_some() {
                let _ = tokio::fs::remove_file(&alias).await;
            }
            let (algo, hash) = if hash_matches {
                expected.clone().unwrap()
            } else {
                ("sha1".to_string(), downloaded.sha1.clone())
            };

            let source = if use_cache {
                let canonical = cache_file_path(&cache, &algo, &hash);
                if cache_is_valid(&canonical, spec, &algo, &hash) {
                    let _ = tokio::fs::remove_file(&temp).await;
                } else {
                    if let Some(parent) = canonical.parent() {
                        tokio::fs::create_dir_all(parent).await?;
                    }
                    let _ = tokio::fs::remove_file(&canonical).await;
                    tokio::fs::rename(&temp, &canonical).await?;
                }
                write_alias(&alias, &algo, &hash, downloaded.size)?;
                canonical
            } else {
                temp.clone()
            };
            materialize(&source, &spec.dest).await?;
            write_marker(&spec.dest, &algo, &hash, downloaded.size)?;
            if !use_cache {
                let _ = tokio::fs::remove_file(&temp).await;
            }
            Ok(())
        }
        Err(error) => {
            if let (Some(tracker), Some(id)) = (&tracker, file_id) {
                tracker.finish(id, false);
            }
            let _ = tokio::fs::remove_file(&temp).await;
            Err(error)
        }
    }
}

/// Number of files downloaded at the same time (`downloadThreads`, 1..=32 by default 16).
pub fn download_concurrency() -> usize {
    download_options().threads.load(Ordering::SeqCst)
}

/// Hashing and archive checks are CPU/disk bound, so validation uses more workers than downloads.
pub fn check_concurrency() -> usize {
    download_concurrency().saturating_mul(2).clamp(4, 64)
}

/// Runs `worker` over every item with bounded concurrency and stops on the first error.
pub async fn download_pool<T, F, Fut>(items: Vec<T>, mut worker: F) -> AppResult<()>
where
    F: FnMut(T) -> Fut,
    Fut: Future<Output = AppResult<()>>,
{
    let futures = items.into_iter().map(|item| worker(item));
    let mut stream = stream::iter(futures).buffer_unordered(download_concurrency());
    while let Some(result) = stream.next().await {
        result?;
    }
    Ok(())
}

/// Downloads a batch of files with bounded concurrency.
async fn download_all_mode(specs: Vec<DownloadSpec>, mode: CacheMode) -> AppResult<()> {
    download_pool(specs, |spec| async move {
        download_file_inner(&spec, None, mode, |_| {}).await
    })
    .await
}

/// Downloads a batch and then walks the whole list again: any file that is missing, truncated or
/// has a wrong checksum is fetched once more. The extra pass is cheap (no network for good files)
/// and closes the gap when an override or a second installer overwrote a file after it was saved.
#[allow(dead_code)]
pub async fn download_all(specs: Vec<DownloadSpec>) -> AppResult<()> {
    download_all_mode(specs.clone(), CacheMode::Global).await?;
    repair_files(&specs).await
}

/// Same for modpack files, which must be fetched from the network instead of the cache.
pub async fn download_all_uncached(specs: Vec<DownloadSpec>) -> AppResult<()> {
    download_all_mode(specs.clone(), CacheMode::Never).await?;
    repair_files_uncached(&specs).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::thread;

    /// The runtime options are global, so tests that change them must not overlap.
    static OPTIONS_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn download_options_are_clamped_and_observable() {
        let _guard = OPTIONS_LOCK.lock().unwrap();
        let threads = download_concurrency();
        let cache = cache_enabled();
        set_download_options(0, false);
        assert_eq!(download_concurrency(), 1);
        assert!(!cache_enabled());
        set_download_options(99, true);
        assert_eq!(download_concurrency(), 32);
        assert!(cache_enabled());
        set_download_options(threads, cache);
    }

    #[test]
    fn hashes_and_size_checks() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, b"hello").unwrap();
        let sha1 = "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d";
        assert_eq!(hash_file(&file, "sha1").unwrap(), sha1);
        assert!(is_file_valid(&file, Some(5), Some(sha1), None));
        // APIs sometimes return upper-case hashes.
        assert!(is_file_valid(&file, Some(5), Some(&sha1.to_ascii_uppercase()), None));
        assert!(!is_file_valid(&file, Some(6), None, None));
        assert!(!is_file_valid(&file, None, Some("0".repeat(40).as_str()), None));
        assert!(!is_file_valid(&dir.path().join("missing"), None, None, None));
    }

    #[test]
    fn marker_detects_truncated_files_without_checksums() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("mod.jar");
        std::fs::write(&file, b"a complete mod").unwrap();
        let hash = hash_file(&file, "sha1").unwrap();
        write_marker(&file, "sha1", &hash, 14).unwrap();
        assert!(is_file_valid(&file, None, None, None));
        std::fs::write(&file, b"a mod").unwrap();
        assert!(!is_file_valid(&file, None, None, None));
        std::fs::write(&file, b"").unwrap();
        assert!(!is_file_valid(&file, None, None, None));
    }

    #[test]
    fn cache_paths_and_url_aliases_are_validated() {
        let dir = tempfile::tempdir().unwrap();
        let path = cache_file_path(dir.path(), "sha1", &"a".repeat(40));
        assert_eq!(path.file_name().unwrap().to_string_lossy(), "a".repeat(40));
        assert_eq!(path.parent().unwrap().file_name().unwrap(), "aa");
        assert!(normalize_hash(&"A".repeat(40), 40).is_some());
        assert!(normalize_hash("../escape", 40).is_none());
        let alias = url_alias_path(dir.path(), "https://cdn.modrinth.com/data/x.jar");
        write_alias(&alias, "sha1", &"b".repeat(40), 123).unwrap();
        assert_eq!(read_alias(&alias), Some(("sha1".to_string(), "b".repeat(40), 123)));
    }

    fn test_server(payload: &'static [u8], hits: Arc<AtomicUsize>) -> String {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        thread::spawn(move || {
            for request in server.incoming_requests() {
                hits.fetch_add(1, Ordering::SeqCst);
                let response = tiny_http::Response::from_data(payload);
                let _ = request.respond(response);
            }
        });
        format!("http://127.0.0.1:{port}/mod.jar")
    }

    #[tokio::test]
    async fn caches_by_checksum_and_deduplicates_parallel_downloads() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("cache");
        let payload = b"shared mod content";
        let hits = Arc::new(AtomicUsize::new(0));
        let url = test_server(payload, hits.clone());
        let hash = hash_file_from_bytes(payload);
        let spec = DownloadSpec {
            url: url.clone(),
            dest: dir.path().join("one.jar"),
            sha1: Some(hash.clone()),
            sha256: None,
            size: Some(payload.len() as u64),
            purpose: "test".to_string(),
        };
        download_file_with_cache(&spec, Some(&cache), |_| {}).await.unwrap();
        async fn fetch(spec: DownloadSpec, cache: PathBuf) -> AppResult<()> {
            download_file_with_cache(&spec, Some(&cache), |_| {}).await
        }
        let second = DownloadSpec { dest: dir.path().join("two.jar"), ..spec.clone() };
        let third = DownloadSpec { dest: dir.path().join("three.jar"), ..spec.clone() };
        futures_util::future::try_join_all([
            fetch(second, cache.clone()),
            fetch(third, cache.clone()),
        ]).await.unwrap();
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        for name in ["one.jar", "two.jar", "three.jar"] {
            assert_eq!(std::fs::read(dir.path().join(name)).unwrap(), payload);
        }
    }

    #[tokio::test]
    async fn repair_files_redownloads_a_corrupted_mod() {
        let _guard = OPTIONS_LOCK.lock().unwrap();
        let threads = download_concurrency();
        let cache = cache_enabled();
        set_download_options(threads, false);
        let dir = tempfile::tempdir().unwrap();
        let payload = b"a mod that must be complete";
        let hits = Arc::new(AtomicUsize::new(0));
        let url = test_server(payload, hits.clone());
        let spec = DownloadSpec {
            url,
            dest: dir.path().join("mod.jar"),
            sha1: Some(hash_file_from_bytes(payload)),
            sha256: None,
            size: Some(payload.len() as u64),
            purpose: "test".to_string(),
        };
        download_file(&spec, |_| {}).await.unwrap();
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        // Simulate an override that overwrote a good mod with a partial copy.
        std::fs::write(&spec.dest, b"bad").unwrap();
        assert!(!is_file_valid(&spec.dest, spec.size, spec.sha1.as_deref(), None));
        repair_files(std::slice::from_ref(&spec)).await.unwrap();
        assert_eq!(std::fs::read(&spec.dest).unwrap(), payload);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        set_download_options(threads, cache);
    }

    #[tokio::test]
    async fn failed_repair_keeps_the_existing_file() {
        let _guard = OPTIONS_LOCK.lock().unwrap();
        let threads = download_concurrency();
        let cache = cache_enabled();
        set_download_options(threads, false);
        let dir = tempfile::tempdir().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let url = test_server(b"wrong bytes from mirror", hits.clone());
        let spec = DownloadSpec {
            url,
            dest: dir.path().join("mod.jar"),
            sha1: Some(hash_file_from_bytes(b"expected bytes for mod")),
            sha256: None,
            size: Some(22),
            purpose: "test".to_string(),
        };
        std::fs::write(&spec.dest, b"original bad bytes").unwrap();
        assert!(repair_files(std::slice::from_ref(&spec)).await.is_err());
        // A failed re-download must never delete what the player already had.
        assert_eq!(std::fs::read(&spec.dest).unwrap(), b"original bad bytes");
        set_download_options(threads, cache);
    }

    #[tokio::test]
    async fn repair_tries_alternate_mirrors() {
        let _guard = OPTIONS_LOCK.lock().unwrap();
        let threads = download_concurrency();
        let cache = cache_enabled();
        set_download_options(threads, false);
        let dir = tempfile::tempdir().unwrap();
        let payload = b"the good mod bytes";
        let dead_hits = Arc::new(AtomicUsize::new(0));
        let good_hits = Arc::new(AtomicUsize::new(0));
        let dead = test_server(b"a corrupted mirror", dead_hits.clone());
        let good = test_server(payload, good_hits.clone());
        let spec = DownloadSpec {
            url: dead.clone(),
            dest: dir.path().join("mod.jar"),
            sha1: Some(hash_file_from_bytes(payload)),
            sha256: None,
            size: Some(payload.len() as u64),
            purpose: "test".to_string(),
        };
        std::fs::write(&spec.dest, b"bad").unwrap();
        repair_files_uncached_urls(vec![(vec![dead, good], spec.clone())]).await.unwrap();
        assert_eq!(std::fs::read(&spec.dest).unwrap(), payload);
        assert!(good_hits.load(Ordering::SeqCst) > 0);
        set_download_options(threads, cache);
    }

    #[tokio::test]
    async fn download_all_repairs_a_damaged_file_before_reporting_success() {
        let _guard = OPTIONS_LOCK.lock().unwrap();
        let threads = download_concurrency();
        let cache = cache_enabled();
        set_download_options(threads, false);
        let dir = tempfile::tempdir().unwrap();
        let payload = b"pack file that must be complete";
        let hits = Arc::new(AtomicUsize::new(0));
        let url = test_server(payload, hits.clone());
        let spec = DownloadSpec {
            url,
            dest: dir.path().join("mod.jar"),
            sha1: Some(hash_file_from_bytes(payload)),
            sha256: None,
            size: Some(payload.len() as u64),
            purpose: "test".to_string(),
        };
        std::fs::write(&spec.dest, b"bad").unwrap();
        download_all(vec![spec.clone()]).await.unwrap();
        assert_eq!(std::fs::read(&spec.dest).unwrap(), payload);
        assert!(is_file_valid(&spec.dest, spec.size, spec.sha1.as_deref(), None));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        set_download_options(threads, cache);
    }

    #[test]
    fn mods_dir_check_rejects_truncated_archives() {
        use std::io::Write;

        let dir = tempfile::tempdir().unwrap();
        let mods = dir.path().join("mods");
        std::fs::create_dir_all(&mods).unwrap();
        let mut zip_bytes = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut zip_bytes);
            zip.start_file("mods.toml", zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(b"name = \"example\"").unwrap();
            zip.finish().unwrap();
        }
        let complete = zip_bytes.into_inner();
        let mod_file = mods.join("example.jar");
        std::fs::write(&mod_file, &complete).unwrap();
        assert!(verify_mods_dir(dir.path()).is_ok());

        // A partially written jar (or an override copied with std::io::copy that stopped early)
        // must be reported instead of being silently accepted.
        std::fs::write(&mod_file, &complete[..complete.len().saturating_sub(5)]).unwrap();
        assert!(verify_mods_dir(dir.path()).is_err());
        std::fs::write(&mod_file, complete).unwrap();
        std::fs::write(mods.join("other.jar.part"), b"incomplete").unwrap();
        assert!(verify_mods_dir(dir.path()).is_err());
    }

    fn hash_file_from_bytes(bytes: &[u8]) -> String {
        hex(&Sha1::digest(bytes))
    }
}
