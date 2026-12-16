use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::errors::{AppError, AppResult};

pub const FRIENDS_SERVER: &str = "https://chaldserver.dynmap.xyz";

fn hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.chars().skip(1).all(|c| c.is_ascii_hexdigit())
}

fn one_of(value: &str, allowed: &[&str]) -> bool {
    allowed.contains(&value)
}

/// The same defaults as `src/main/settings.ts` / `src/shared/theme.ts` / `src/shared/dns.ts`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub instances_dir: String,
    pub downloads_dir: String,
    /// How many files to download in parallel (1..=32).
    pub download_threads: u32,
    /// Reuse bytes from the shared content cache instead of downloading them again.
    pub download_cache: bool,
    pub java_path: String,
    pub memory_min_mb: u32,
    pub memory_max_mb: u32,
    pub memory_auto: bool,
    pub jvm_args: String,
    pub width: u32,
    pub height: u32,
    pub fullscreen: bool,
    pub close_behavior: String,
    pub check_updates: bool,
    pub auto_download_updates: bool,
    pub auto_install_updates: bool,
    pub update_repo: String,
    pub ui_sounds: bool,
    pub sound_volume: u32,
    pub discord_rpc: bool,
    pub discord_show_instance: bool,
    pub theme_bg: String,
    pub theme_accent: String,
    pub theme_secondary: String,
    pub theme_highlight: String,
    pub ui_scale: u32,
    pub corner_style: String,
    pub density: String,
    pub panel_opacity: u32,
    pub accent_strength: u32,
    pub glow: u32,
    pub font_scale: u32,
    pub border_width: u32,
    pub elevation: u32,
    pub hover_effect: String,
    pub button_style: String,
    pub titlebar_style: String,
    pub sidebar_style: String,
    pub nav_highlight: String,
    pub scrollbar_style: String,
    pub show_tagline: bool,
    pub font_mode: String,
    pub animations: bool,
    pub compact_sidebar: bool,
    pub sidebar_width: u32,
    pub hidden_pages: Vec<String>,
    pub sidebar_side: String,
    pub panel_side: String,
    pub panel_width: u32,
    pub show_status_bar: bool,
    /// Custom background picture id (the image itself lives in the renderer's IndexedDB).
    pub bg_image: String,
    pub bg_opacity: u32,
    pub bg_dim: u32,
    pub bg_blur: u32,
    pub bg_panel_blur: u32,
    pub bg_fit: String,
    pub bg_position: String,
    pub bg_saturation: u32,
    pub bg_brightness: u32,
    pub bg_hue: u32,
    pub bg_motion: bool,
    /// User AI settings. `ai_plugin_writing` gates the create_launcher_plugin tool.
    pub ai_instructions: String,
    pub ai_plugin_writing: bool,
    pub custom_css: String,
    pub custom_html: String,
    pub dns_mode: String,
    pub dns_servers: String,
    pub dns_doh_url: String,
    pub ms_client_id: String,
    pub account_mode: String,
    pub offline_name: String,
    pub last_instance_id: Option<String>,
    pub language: String,
    pub launcher_import_seen: bool,
    pub friends_server_url: String,
    /// Developer mode: shows the separate Chald Studio tab.
    pub developer_mode: bool,
    /// Never open the automatic "repair build" menu after a game exit or crash.
    pub dont_show_repair_menu: bool,
    /// Home screen: the unified hub with in-place panels or the previous stage.
    pub home_style: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            instances_dir: String::new(),
            downloads_dir: String::new(),
            download_threads: 16,
            download_cache: true,
            java_path: String::new(),
            memory_min_mb: 1024,
            memory_max_mb: 4096,
            memory_auto: true,
            jvm_args: "-XX:+UseG1GC".to_string(),
            width: 1280,
            height: 720,
            fullscreen: false,
            close_behavior: "quit".to_string(),
            check_updates: true,
            auto_download_updates: true,
            auto_install_updates: true,
            update_repo: String::new(),
            ui_sounds: true,
            sound_volume: 50,
            discord_rpc: true,
            discord_show_instance: true,
            theme_bg: "#020d18".to_string(),
            theme_accent: "#00acff".to_string(),
            theme_secondary: "#289d85".to_string(),
            theme_highlight: "#00d5ff".to_string(),
            ui_scale: 100,
            corner_style: "normal".to_string(),
            density: "normal".to_string(),
            panel_opacity: 100,
            accent_strength: 100,
            glow: 100,
            font_scale: 100,
            border_width: 1,
            elevation: 100,
            hover_effect: "glow".to_string(),
            button_style: "solid".to_string(),
            titlebar_style: "gradient".to_string(),
            sidebar_style: "gradient".to_string(),
            nav_highlight: "bar".to_string(),
            scrollbar_style: "thin".to_string(),
            show_tagline: true,
            font_mode: "pixel".to_string(),
            animations: true,
            compact_sidebar: false,
            sidebar_width: 232,
            hidden_pages: Vec::new(),
            sidebar_side: "left".to_string(),
            panel_side: "right".to_string(),
            panel_width: 380,
            show_status_bar: true,
            bg_image: String::new(),
            bg_opacity: 100,
            bg_dim: 35,
            bg_blur: 0,
            bg_panel_blur: 12,
            bg_fit: "cover".to_string(),
            bg_position: "center".to_string(),
            bg_saturation: 100,
            bg_brightness: 100,
            bg_hue: 0,
            bg_motion: false,
            ai_instructions: String::new(),
            ai_plugin_writing: false,
            custom_css: String::new(),
            custom_html: String::new(),
            dns_mode: "system".to_string(),
            dns_servers: "1.1.1.1, 8.8.8.8".to_string(),
            dns_doh_url: "https://cloudflare-dns.com/dns-query".to_string(),
            ms_client_id: String::new(),
            account_mode: "microsoft".to_string(),
            offline_name: String::new(),
            last_instance_id: None,
            language: "ru".to_string(),
            launcher_import_seen: false,
            friends_server_url: FRIENDS_SERVER.to_string(),
            developer_mode: false,
            dont_show_repair_menu: false,
            home_style: "unified".to_string(),
        }
    }
}

/// Keys the UI may change. Everything else is rejected, like the `.strict()` zod patch schema.
const PATCH_KEYS: &[&str] = &[
    "instancesDir",
    "downloadsDir",
    "downloadThreads",
    "downloadCache",
    "javaPath",
    "memoryMinMb",
    "memoryMaxMb",
    "memoryAuto",
    "jvmArgs",
    "width",
    "height",
    "fullscreen",
    "closeBehavior",
    "checkUpdates",
    "autoDownloadUpdates",
    "autoInstallUpdates",
    "updateRepo",
    "uiSounds",
    "soundVolume",
    "discordRpc",
    "discordShowInstance",
    "themeBg",
    "themeAccent",
    "themeSecondary",
    "themeHighlight",
    "uiScale",
    "cornerStyle",
    "density",
    "panelOpacity",
    "accentStrength",
    "glow",
    "fontScale",
    "borderWidth",
    "elevation",
    "hoverEffect",
    "buttonStyle",
    "titlebarStyle",
    "sidebarStyle",
    "navHighlight",
    "scrollbarStyle",
    "showTagline",
    "fontMode",
    "animations",
    "compactSidebar",
    "sidebarWidth",
    "hiddenPages",
    "sidebarSide",
    "panelSide",
    "panelWidth",
    "showStatusBar",
    "bgImage",
    "bgOpacity",
    "bgDim",
    "bgBlur",
    "bgPanelBlur",
    "bgFit",
    "bgPosition",
    "bgSaturation",
    "bgBrightness",
    "bgHue",
    "bgMotion",
    "aiInstructions",
    "aiPluginWriting",
    "customCss",
    "customHtml",
    "dnsMode",
    "dnsServers",
    "dnsDohUrl",
    "msClientId",
    "accountMode",
    "offlineName",
    "lastInstanceId",
    "language",
    "launcherImportSeen",
    "friendsServerUrl",
    "developerMode",
    "dontShowRepairMenu",
    "homeStyle",
];

impl Settings {
    fn validate(&self) -> AppResult<()> {
        let bad = |message: &str| Err(AppError::new("SETTINGS_INVALID", message));

        if !(1..=32).contains(&self.download_threads) {
            return bad("Число потоков загрузки: от 1 до 32");
        }
        if self.memory_min_mb < 256 || self.memory_min_mb > 65_536 {
            return bad("Минимум памяти: от 256 до 65536 МБ");
        }
        if self.memory_max_mb < 256 || self.memory_max_mb > 65_536 {
            return bad("Максимум памяти: от 256 до 65536 МБ");
        }
        if self.memory_min_mb > self.memory_max_mb {
            return bad("Минимум памяти не может быть больше максимума");
        }
        if !(320..=7680).contains(&self.width) || !(240..=4320).contains(&self.height) {
            return bad("Некорректный размер окна");
        }
        if self.sound_volume > 100 {
            return bad("Громкость: 0–100");
        }
        if !(80..=130).contains(&self.ui_scale) {
            return bad("Масштаб интерфейса: 80–130%");
        }
        if !(40..=100).contains(&self.panel_opacity) {
            return bad("Непрозрачность панелей: 40–100%");
        }
        if !(30..=100).contains(&self.accent_strength) {
            return bad("Насыщенность акцента: 30–100%");
        }
        if self.glow > 100 {
            return bad("Свечение: 0–100");
        }
        if !(85..=125).contains(&self.font_scale) {
            return bad("Размер текста: 85–125%");
        }
        if self.border_width > 3 || self.elevation > 100 {
            return bad("Некорректная толщина линий или тень");
        }
        if !(260..=560).contains(&self.panel_width) {
            return bad("Ширина панели: 260–560 пикселей");
        }
        if !(180..=320).contains(&self.sidebar_width) {
            return bad("Ширина бокового меню: 180–320 пикселей");
        }
        if !self.bg_image.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            return bad("Некорректный идентификатор фона");
        }
        if !(10..=100).contains(&self.bg_opacity) || self.bg_dim > 80 || self.bg_blur > 40 || self.bg_panel_blur > 30 {
            return bad("Некорректные настройки фона");
        }
        if self.bg_saturation > 200 || !(50..=150).contains(&self.bg_brightness) || self.bg_hue > 360 {
            return bad("Некорректные цветовые фильтры фона");
        }
        if self.ai_instructions.chars().count() > 4000 {
            return bad("Инструкции Чалди: не длиннее 4000 символов");
        }
        if !one_of(&self.close_behavior, &["quit", "minimize-while-playing"]) {
            return bad("Некорректное поведение при закрытии");
        }
        if !one_of(&self.corner_style, &["sharp", "normal", "round"]) {
            return bad("Некорректный стиль углов");
        }
        if !one_of(&self.density, &["compact", "normal", "roomy"]) {
            return bad("Некорректная плотность интерфейса");
        }
        if !one_of(&self.bg_fit, &["cover", "contain", "stretch", "tile"]) {
            return bad("Некорректное заполнение фона");
        }
        if !one_of(&self.bg_position, &["center", "top", "bottom", "left", "right"]) {
            return bad("Некорректное положение фона");
        }
        if !one_of(&self.hover_effect, &["glow", "lift", "none"]) {
            return bad("Некорректный эффект наведения");
        }
        if !one_of(&self.button_style, &["solid", "outline", "soft"]) {
            return bad("Некорректный стиль кнопок");
        }
        if !one_of(&self.titlebar_style, &["gradient", "solid", "glass"]) {
            return bad("Некорректный стиль шапки");
        }
        if !one_of(&self.sidebar_style, &["gradient", "solid", "transparent"]) {
            return bad("Некорректный стиль бокового меню");
        }
        if !one_of(&self.nav_highlight, &["bar", "pill", "underline"]) {
            return bad("Некорректное выделение вкладки");
        }
        if !one_of(&self.scrollbar_style, &["thin", "normal", "hidden"]) {
            return bad("Некорректный стиль полос прокрутки");
        }
        if !one_of(&self.font_mode, &["pixel", "clean"]) {
            return bad("Некорректный шрифт");
        }
        if !one_of(&self.sidebar_side, &["left", "right"]) {
            return bad("Некорректная сторона меню");
        }
        if !one_of(&self.panel_side, &["right", "left", "bottom", "hidden"]) {
            return bad("Некорректная сторона панели");
        }
        if !one_of(&self.dns_mode, &["system", "plain", "doh"]) {
            return bad("Некорректный режим DNS");
        }
        if !one_of(&self.account_mode, &["microsoft", "offline", "elyby"]) {
            return bad("Некорректный режим аккаунта");
        }
        if !one_of(&self.home_style, &["unified", "stage"]) {
            return bad("Некорректный дизайн главной");
        }
        if !one_of(&self.language, &["en", "ru", "kk", "be", "uk", "uz", "ky", "az", "tr", "de", "es", "fr"]) {
            return bad("Некорректный язык");
        }
        for (name, value) in [
            ("themeBg", &self.theme_bg),
            ("themeAccent", &self.theme_accent),
            ("themeSecondary", &self.theme_secondary),
            ("themeHighlight", &self.theme_highlight),
        ] {
            if !hex_color(value) {
                return Err(AppError::new("SETTINGS_INVALID", format!("{name}: нужен цвет #rrggbb")));
            }
        }
        for (name, value) in [
            ("instancesDir", &self.instances_dir),
            ("downloadsDir", &self.downloads_dir),
            ("javaPath", &self.java_path),
        ] {
            if !value.trim().is_empty() && !Path::new(value).is_absolute() {
                return Err(AppError::new("SETTINGS_INVALID", format!("{name}: путь должен быть абсолютным")));
            }
        }
        if !self.update_repo.is_empty() {
            let ok = self
                .update_repo
                .split_once('/')
                .map(|(owner, repo)| {
                    !owner.is_empty()
                        && !repo.is_empty()
                        && !repo.contains('/')
                        && owner
                            .chars()
                            .chain(repo.chars())
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
                })
                .unwrap_or(false);
            if !ok {
                return bad("Репозиторий обновлений: формат «владелец/репозиторий»");
            }
        }
        if let Some(id) = &self.last_instance_id {
            if id.len() > 64 {
                return bad("Некорректный ID последнего инстанса");
            }
        }
        if !self.offline_name.is_empty() && !crate::paths::is_offline_name(&self.offline_name) {
            return bad("Ник: 3–16 символов, только A-Z, a-z, 0-9 и «_»");
        }
        Ok(())
    }

    /// Applies a partial update (the same shape the renderer sends to `settings:set`).
    pub fn apply_patch(&mut self, patch: &Value) -> AppResult<()> {
        let object = patch
            .as_object()
            .ok_or_else(|| AppError::new("SETTINGS_INVALID", "Ожидался объект настроек"))?;
        for key in object.keys() {
            if !PATCH_KEYS.contains(&key.as_str()) {
                return Err(AppError::new("SETTINGS_INVALID", format!("Неизвестная настройка: {key}")));
            }
        }
        let mut current = serde_json::to_value(&*self)?;
        let map: &mut Map<String, Value> = current
            .as_object_mut()
            .ok_or_else(|| AppError::new("SETTINGS_INVALID", "Некорректные настройки"))?;
        for (key, value) in object {
            map.insert(key.clone(), value.clone());
        }
        let mut next: Settings = serde_json::from_value(current)
            .map_err(|e| AppError::new("SETTINGS_INVALID", format!("Некорректные настройки: {e}")))?;
        next.friends_server_url = FRIENDS_SERVER.to_string();
        next.validate()?;
        *self = next;
        Ok(())
    }
}

/// Cached `settings.json` with atomic writes (like `src/main/settings.ts` + `storage.ts`).
pub struct SettingsStore {
    file: PathBuf,
    cache: Mutex<Option<Settings>>,
    write_lock: Mutex<()>,
}

impl SettingsStore {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            file: data_dir.join("settings.json"),
            cache: Mutex::new(None),
            write_lock: Mutex::new(()),
        }
    }

    fn load(&self) -> Settings {
        let stored: Value = fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or(Value::Null);
        let defaults = serde_json::to_value(Settings::default()).unwrap_or(Value::Null);
        let merged = match (defaults, stored) {
            (Value::Object(mut base), Value::Object(extra)) => {
                for (key, value) in extra {
                    base.insert(key, value);
                }
                Value::Object(base)
            }
            (defaults, _) => defaults,
        };
        let mut settings: Settings = serde_json::from_value(merged).unwrap_or_default();
        settings.friends_server_url = FRIENDS_SERVER.to_string();
        if settings.validate().is_err() {
            settings = Settings::default();
        }
        settings
    }

    pub fn get(&self) -> AppResult<Settings> {
        let mut guard = self.cache.lock().unwrap();
        if let Some(settings) = guard.as_ref() {
            return Ok(settings.clone());
        }
        let settings = self.load();
        *guard = Some(settings.clone());
        Ok(settings)
    }

    pub fn set(&self, patch: &Value) -> AppResult<Settings> {
        let _write = self.write_lock.lock().unwrap();
        let mut settings = self.get()?;
        settings.apply_patch(patch)?;
        self.save(&settings)?;
        *self.cache.lock().unwrap() = Some(settings.clone());
        Ok(settings)
    }

    fn save(&self, settings: &Settings) -> AppResult<()> {
        if let Some(parent) = self.file.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_vec_pretty(settings)?;
        let tmp = self.file.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        fs::rename(&tmp, &self.file)?;
        Ok(())
    }
}

/// The same payload `auth:state` returns (`AuthState` in `src/shared/types.ts`).
#[allow(dead_code)]
pub fn auth_state(settings: &Settings) -> Value {
    let offline = settings.account_mode == "offline";
    let name_ok = offline && crate::paths::is_offline_name(&settings.offline_name);
    json!({
        "mode": if offline { "offline" } else { "microsoft" },
        "loggedIn": name_ok,
        "name": if name_ok { Value::String(settings.offline_name.clone()) } else { Value::Null },
        "uuid": if name_ok {
            Value::String(crate::offline::uuid(&settings.offline_name))
        } else {
            Value::Null
        },
        "configured": false,
        "encryptionAvailable": false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_valid_and_locked_to_the_friends_server() {
        let settings = Settings::default();
        settings.validate().unwrap();
        assert_eq!(settings.friends_server_url, FRIENDS_SERVER);
        assert_eq!(settings.language, "ru");
        assert_eq!(settings.theme_bg, "#020d18");
    }

    #[test]
    fn patch_merges_and_validates() {
        let mut settings = Settings::default();
        settings.apply_patch(&json!({ "memoryMaxMb": 8192, "uiSounds": false })).unwrap();
        assert_eq!(settings.memory_max_mb, 8192);
        assert!(!settings.ui_sounds);
        assert!(settings.apply_patch(&json!({ "nope": 1 })).is_err());
        assert!(settings.apply_patch(&json!({ "soundVolume": 101 })).is_err());
        assert!(settings.apply_patch(&json!({ "memoryMinMb": 9000, "memoryMaxMb": 1000 })).is_err());
        assert!(settings.apply_patch(&json!({ "instancesDir": "relative/path" })).is_err());
    }

    #[test]
    fn the_friends_server_cannot_be_changed() {
        let mut settings = Settings::default();
        settings.apply_patch(&json!({ "friendsServerUrl": "https://evil.example" })).unwrap();
        assert_eq!(settings.friends_server_url, FRIENDS_SERVER);
    }

    #[test]
    fn settings_store_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        store.set(&json!({ "memoryMaxMb": 6000, "offlineName": "Steve" })).unwrap();
        let again = SettingsStore::new(dir.path());
        let loaded = again.get().unwrap();
        assert_eq!(loaded.memory_max_mb, 6000);
        assert_eq!(loaded.offline_name, "Steve");
        // a corrupted file falls back to defaults instead of crashing
        fs::write(dir.path().join("settings.json"), "{not json").unwrap();
        let broken = SettingsStore::new(dir.path());
        assert_eq!(broken.get().unwrap().memory_max_mb, 4096);
    }

    #[test]
    fn auth_state_offline() {
        let mut settings = Settings::default();
        settings.account_mode = "offline".to_string();
        settings.offline_name = "Steve".to_string();
        let state = auth_state(&settings);
        assert_eq!(state["mode"], "offline");
        assert_eq!(state["loggedIn"], true);
        assert_eq!(state["name"], "Steve");
        assert_eq!(state["uuid"].as_str().unwrap().len(), 36);
    }
}
