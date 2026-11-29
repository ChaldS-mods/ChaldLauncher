//! Статус в Discord: что игрок делает в лаунчере. Порт `src/main/presence.ts`.

use std::sync::Mutex;

use serde_json::{json, Value};

use crate::config::DEFAULT_DISCORD_CLIENT_ID;
use crate::discord::DiscordRpc;
use crate::errors::{AppError, AppResult};

pub const PAGES: &[&str] = &[
    "home", "instances", "servers", "versions", "mods", "resourcepacks", "wardrobe", "friends", "ai", "studio", "plugins", "modrinth", "console", "mojang", "improvements", "settings",
];

/// Имя картинки, загруженной в приложение Discord (Rich Presence → Art Assets).
const LOGO_ASSET: &str = "logo";
const DOWNLOAD_URL: &str = "https://github.com/ChaldS-mods/ChaldLauncher/releases/latest";

fn page_label(lang: &str, page: &str) -> &'static str {
    match (lang, page) {
        ("en", "servers") => "Managing local servers",
        ("en", "versions") => "Browsing Minecraft versions",
        ("en", "mods") => "Managing mods",
        ("en", "resourcepacks") => "Managing resource packs",
        ("en", "wardrobe") => "In the wardrobe",
        ("en", "friends") => "With friends",
        ("en", "ai") => "Chatting with Chaldi",
        ("en", "studio") => "Working in Chald Studio",
        ("en", "plugins") => "Managing plugins",
        ("en", "modrinth") => "Browsing mods (CF+MR)",
        ("en", "console") => "Viewing the console",
        ("en", "mojang") => "Browsing other Mojang games",
        ("en", "improvements") => "Tuning performance",
        ("en", "settings") => "In settings",
        ("en", _) => "In the main menu",

        ("kk", "servers") => "Жергілікті серверлерді басқаруда",
        ("kk", "versions") => "Minecraft нұсқасын таңдауда",
        ("kk", "mods") => "Модтарды баптауда",
        ("kk", "resourcepacks") => "Ресурс пакеттерін баптауда",
        ("kk", "wardrobe") => "Гардеробта",
        ("kk", "friends") => "Достарда",
        ("kk", "ai") => "Чалдимен сөйлесуде",
        ("kk", "studio") => "Chald Studio-да жұмыс істеуде",
        ("kk", "plugins") => "Плагіндерді басқаруда",
        ("kk", "modrinth") => "Мод іздеуде CF+MR",
        ("kk", "console") => "Консольді қарауда",
        ("kk", "mojang") => "Mojang-тың басқа ойындарын қарауда",
        ("kk", "improvements") => "Өнімділікті жақсартуда",
        ("kk", "settings") => "Баптауларда",
        ("kk", _) => "Негізгі мәзірде",

        ("be", "servers") => "Кіруе лакальныя серверы",
        ("be", "versions") => "Выбірае версію Minecraft",
        ("be", "mods") => "Наладжвае моды",
        ("be", "resourcepacks") => "Наладжвае рэсурспакі",
        ("be", "wardrobe") => "У гардэробе",
        ("be", "friends") => "У сябрах",
        ("be", "ai") => "Размаўляе з Чалди",
        ("be", "studio") => "Працуе ў Chald Studio",
        ("be", "plugins") => "Кіруе плагінамі",
        ("be", "modrinth") => "Шукае моды CF+MR",
        ("be", "console") => "Глядзіць кансоль",
        ("be", "mojang") => "Праглядае іншыя гульні Mojang",
        ("be", "improvements") => "Паляпшае прадукцыйнасць",
        ("be", "settings") => "У наладах",
        ("be", _) => "У галоўным меню",

        ("ru", "servers") => "Управляет локальными серверами",
        ("ru", "versions") => "Выбирает версию Minecraft",
        ("ru", "mods") => "Настраивает моды",
        ("ru", "resourcepacks") => "Настраивает ресурспаки",
        ("ru", "wardrobe") => "В гардеробе",
        ("ru", "friends") => "В друзьях",
        ("ru", "ai") => "Общается с Чалди",
        ("ru", "studio") => "Работает в Chald Studio",
        ("ru", "plugins") => "Управляет плагинами",
        ("ru", "modrinth") => "Ищет моды CF+MR",
        ("ru", "console") => "Смотрит консоль",
        ("ru", "mojang") => "Смотрит другие игры Mojang",
        ("ru", "improvements") => "Улучшает производительность",
        ("ru", "settings") => "В настройках",
        ("ru", _) => "В главном меню",

        ("uk", "servers") => "Керує локальними серверами",
        ("uk", "versions") => "Обирає версію Minecraft",
        ("uk", "mods") => "Налаштовує моди",
        ("uk", "resourcepacks") => "Налаштовує набори ресурсів",
        ("uk", "wardrobe") => "У гардеробі",
        ("uk", "friends") => "У друзів",
        ("uk", "ai") => "Спілкується з Чалді",
        ("uk", "studio") => "Працює в Chald Studio",
        ("uk", "plugins") => "Керує плагінами",
        ("uk", "modrinth") => "Шукає моди CF+MR",
        ("uk", "console") => "Переглядає консоль",
        ("uk", "mojang") => "Переглядає інші ігри Mojang",
        ("uk", "improvements") => "Покращує продуктивність",
        ("uk", "settings") => "У налаштуваннях",
        ("uk", _) => "У головному меню",

        ("uz", "servers") => "Mahalliy serverlarni boshqarmoqda",
        ("uz", "versions") => "Minecraft versiyasini tanlamoqda",
        ("uz", "mods") => "Modlarni sozlamoqda",
        ("uz", "resourcepacks") => "Resurs paketlarini sozlamoqda",
        ("uz", "wardrobe") => "Garderobda",
        ("uz", "friends") => "Do‘stlar bilan",
        ("uz", "ai") => "Chaldi bilan suhbatlashmoqda",
        ("uz", "studio") => "Chald Studio da ishlamoqda",
        ("uz", "plugins") => "Plaginlarni boshqarmoqda",
        ("uz", "modrinth") => "CF+MR modlarini qidirmoqda",
        ("uz", "console") => "Konsolni ko‘rmoqda",
        ("uz", "mojang") => "Mojangning boshqa o‘yinlarini ko‘rmoqda",
        ("uz", "improvements") => "Unumdorlikni oshirmoqda",
        ("uz", "settings") => "Sozlamalarda",
        ("uz", _) => "Bosh menyuda",

        ("ky", "servers") => "Жергиликтүү серверлерди башкарууда",
        ("ky", "versions") => "Minecraft версиясын тандап жатат",
        ("ky", "mods") => "Моддорду тууралап жатат",
        ("ky", "resourcepacks") => "Ресурс пакеттерди тууралап жатат",
        ("ky", "wardrobe") => "Гардеробто",
        ("ky", "friends") => "Достор менен",
        ("ky", "ai") => "Чалди менен сүйлөшүп жатат",
        ("ky", "studio") => "Chald Studioдо иштеп жатат",
        ("ky", "plugins") => "Плагиндерди башкарып жатат",
        ("ky", "modrinth") => "CF+MR моддорун издеп жатат",
        ("ky", "console") => "Консольду көрүп жатат",
        ("ky", "mojang") => "Mojangдын башка оюндарын көрүп жатат",
        ("ky", "improvements") => "Өндүрүмдүүлүктү жакшыртууда",
        ("ky", "settings") => "Жөндөөлөрдө",
        ("ky", _) => "Башкы менюда",

        ("az", "servers") => "Yerli serverləri idarə edir",
        ("az", "versions") => "Minecraft versiyasını seçir",
        ("az", "mods") => "Modları tənzimləyir",
        ("az", "resourcepacks") => "Resurs paketlərini tənzimləyir",
        ("az", "wardrobe") => "Qarderobda",
        ("az", "friends") => "Dostları ilə",
        ("az", "ai") => "Chaldi ilə danışır",
        ("az", "studio") => "Chald Studio-da işləyir",
        ("az", "plugins") => "Plaginləri idarə edir",
        ("az", "modrinth") => "CF+MR modlarını axtarır",
        ("az", "console") => "Konsola baxır",
        ("az", "mojang") => "Mojang-ın digər oyunlarına baxır",
        ("az", "improvements") => "Performansı artırır",
        ("az", "settings") => "Tənzimləmələrdə",
        ("az", _) => "Ana menyuda",

        ("tr", "servers") => "Yerel sunucuları yönetiyor",
        ("tr", "versions") => "Minecraft sürümünü seçiyor",
        ("tr", "mods") => "Modları düzenliyor",
        ("tr", "resourcepacks") => "Kaynak paketlerini düzenliyor",
        ("tr", "wardrobe") => "Gardırop’ta",
        ("tr", "friends") => "Arkadaşlarıyla",
        ("tr", "ai") => "Chaldi ile sohbet ediyor",
        ("tr", "studio") => "Chald Studio’da çalışıyor",
        ("tr", "plugins") => "Eklentileri yönetiyor",
        ("tr", "modrinth") => "CF+MR modlarını arıyor",
        ("tr", "console") => "Konsolu izliyor",
        ("tr", "mojang") => "Diğer Mojang oyunlarına bakıyor",
        ("tr", "improvements") => "Performansı iyileştiriyor",
        ("tr", "settings") => "Ayarlarda",
        ("tr", _) => "Ana menüde",

        ("de", "servers") => "Verwaltet lokale Server",
        ("de", "versions") => "Wählt eine Minecraft-Version",
        ("de", "mods") => "Verwaltet Mods",
        ("de", "resourcepacks") => "Verwaltet Ressourcenpakete",
        ("de", "wardrobe") => "In der Garderobe",
        ("de", "friends") => "Bei Freunden",
        ("de", "ai") => "Spricht mit Chaldi",
        ("de", "studio") => "Arbeitet in Chald Studio",
        ("de", "plugins") => "Verwaltet Plugins",
        ("de", "modrinth") => "Sucht Mods (CF+MR)",
        ("de", "console") => "Sieht sich die Konsole an",
        ("de", "mojang") => "Sieht sich andere Mojang-Spiele an",
        ("de", "improvements") => "Optimiert die Leistung",
        ("de", "settings") => "In den Einstellungen",
        ("de", _) => "Im Hauptmenü",

        ("es", "servers") => "Gestionando servidores locales",
        ("es", "versions") => "Elige una versión de Minecraft",
        ("es", "mods") => "Configurando mods",
        ("es", "resourcepacks") => "Configurando paquetes de recursos",
        ("es", "wardrobe") => "En el armario",
        ("es", "friends") => "Con amigos",
        ("es", "ai") => "Chateando con Chaldi",
        ("es", "studio") => "Trabajando en Chald Studio",
        ("es", "plugins") => "Gestionando plugins",
        ("es", "modrinth") => "Buscando mods (CF+MR)",
        ("es", "console") => "Viendo la consola",
        ("es", "mojang") => "Viendo otros juegos de Mojang",
        ("es", "improvements") => "Mejorando el rendimiento",
        ("es", "settings") => "En los ajustes",
        ("es", _) => "En el menú principal",

        ("fr", "servers") => "Gère les serveurs locaux",
        ("fr", "versions") => "Choix d’une version de Minecraft",
        ("fr", "mods") => "Gestion des mods",
        ("fr", "resourcepacks") => "Gestion des packs de ressources",
        ("fr", "wardrobe") => "Dans le dressing",
        ("fr", "friends") => "Avec des amis",
        ("fr", "ai") => "Discussion avec Chaldi",
        ("fr", "studio") => "Travail dans Chald Studio",
        ("fr", "plugins") => "Gestion des plugins",
        ("fr", "modrinth") => "Recherche de mods (CF+MR)",
        ("fr", "console") => "Consultation de la console",
        ("fr", "mojang") => "Consultation d’autres jeux Mojang",
        ("fr", "improvements") => "Améliore les performances",
        ("fr", "settings") => "Dans les paramètres",
        ("fr", _) => "Dans le menu principal",

        (_, page) => page_label("en", page),
    }
}

fn playing_text(lang: &str, name: Option<&str>) -> String {
    match (lang, name) {
        ("en", Some(n)) => format!("Playing “{n}”"),
        ("en", None) => "Playing Minecraft".to_string(),
        ("kk", Some(n)) => format!("«{n}» ойнауда"),
        ("kk", None) => "Minecraft ойнауда".to_string(),
        ("be", Some(n)) => format!("Гуляе ў «{n}»"),
        ("be", None) => "Гуляе ў Minecraft".to_string(),
        ("ru", Some(n)) => format!("Играет в «{n}»"),
        ("ru", None) => "Играет в Minecraft".to_string(),
        ("uk", Some(n)) => format!("Грає в «{n}»"),
        ("uk", None) => "Грає в Minecraft".to_string(),
        ("uz", Some(n)) => format!("«{n}» o‘ynamoqda"),
        ("uz", None) => "Minecraft o‘ynamoqda".to_string(),
        ("ky", Some(n)) => format!("«{n}» ойноп жатат"),
        ("ky", None) => "Minecraft ойноп жатат".to_string(),
        ("az", Some(n)) => format!("«{n}» oynayır"),
        ("az", None) => "Minecraft oynayır".to_string(),
        ("tr", Some(n)) => format!("“{n}” oynuyor"),
        ("tr", None) => "Minecraft oynuyor".to_string(),
        ("de", Some(n)) => format!("Spielt „{n}“"),
        ("de", None) => "Spielt Minecraft".to_string(),
        ("es", Some(n)) => format!("Jugando a «{n}»"),
        ("es", None) => "Jugando a Minecraft".to_string(),
        ("fr", Some(n)) => format!("Joue à « {n} »"),
        ("fr", None) => "Joue à Minecraft".to_string(),
        (_, Some(n)) => format!("Playing “{n}”"),
        (_, None) => "Playing Minecraft".to_string(),
    }
}

fn download_label(lang: &str) -> &'static str {
    match lang {
        "en" => "Download launcher",
        "ru" => "Скачать лаунчер",
        "kk" => "Лаунчерді жүктеу",
        "be" => "Спампаваць лаўнчар",
        "uk" => "Завантажити лаунчер",
        "uz" => "Launcherni yuklab olish",
        "ky" => "Лаунчерди жүктөө",
        "az" => "Launçeri yüklə",
        "tr" => "Launcher’ı indir",
        "de" => "Launcher herunterladen",
        "es" => "Descargar launcher",
        "fr" => "Télécharger le launcher",
        _ => "Download launcher",
    }
}

fn loader_name(loader: &str) -> Option<&'static str> {
    match loader {
        "fabric" => Some("Fabric"),
        "quilt" => Some("Quilt"),
        "forge" => Some("Forge"),
        "neoforge" => Some("NeoForge"),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub struct Playing {
    pub id: String,
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    /// мс с начала эпохи
    pub since_ms: i64,
}

pub fn build_activity(page: &str, playing: Option<&Playing>, show_instance: bool, app_version: &str, started_ms: i64, lang: &str) -> Value {
    let lang = if ["en", "ru", "kk", "be", "uk", "uz", "ky", "az", "tr", "de", "es", "fr"].contains(&lang) { lang } else { "en" };
    let assets = json!({ "large_image": LOGO_ASSET, "large_text": format!("Chald Launcher {app_version}") });
    let buttons = json!([{ "label": download_label(lang), "url": DOWNLOAD_URL }]);
    if let Some(p) = playing {
        let loader = loader_name(&p.loader).map(|n| format!(" · {n}")).unwrap_or_default();
        return json!({
            "details": playing_text(lang, if show_instance { Some(p.name.as_str()) } else { None }),
            "state": format!("Minecraft {}{}", p.mc_version, loader),
            "timestamps": { "start": p.since_ms / 1000 },
            "assets": assets,
            "buttons": buttons,
        });
    }
    json!({
        "details": page_label(lang, page),
        "state": format!("Chald Launcher {app_version}"),
        "timestamps": { "start": started_ms / 1000 },
        "assets": assets,
        "buttons": buttons,
    })
}

struct Inner {
    rpc: Option<DiscordRpc>,
    enabled: bool,
    show_instance: bool,
    language: String,
    page: String,
    playing: Vec<Playing>,
}

pub struct PresenceService {
    inner: Mutex<Inner>,
    started_ms: i64,
}

impl PresenceService {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner { rpc: None, enabled: false, show_instance: true, language: "ru".into(), page: "instances".into(), playing: Vec::new() }),
            started_ms: chrono::Utc::now().timestamp_millis(),
        }
    }

    fn push(&self, inner: &Inner) {
        if !inner.enabled {
            return;
        }
        if let Some(rpc) = &inner.rpc {
            rpc.set_activity(Some(build_activity(
                &inner.page,
                inner.playing.last(),
                inner.show_instance,
                env!("CARGO_PKG_VERSION"),
                self.started_ms,
                &inner.language,
            )));
        }
    }

    pub fn configure(&self, enabled: bool, show_instance: bool, language: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.show_instance = show_instance;
        if ["en", "ru", "kk", "be", "uk", "uz", "ky", "az", "tr", "de", "es", "fr"].contains(&language) {
            inner.language = language.to_string();
        }
        let on = enabled && !DEFAULT_DISCORD_CLIENT_ID.is_empty();
        if on && inner.rpc.is_none() {
            inner.rpc = Some(DiscordRpc::start(DEFAULT_DISCORD_CLIENT_ID.to_string(), std::process::id()));
        } else if !on {
            if let Some(rpc) = inner.rpc.take() {
                rpc.stop();
            }
        }
        inner.enabled = on;
        self.push(&inner);
    }

    pub fn set_page(&self, page: &str) -> AppResult<()> {
        if !PAGES.contains(&page) {
            return Err(AppError::new("INVALID_ARGS", "Неизвестная страница"));
        }
        let mut inner = self.inner.lock().unwrap();
        inner.page = page.to_string();
        self.push(&inner);
        Ok(())
    }

    pub fn game_started(&self, info: Playing) {
        let mut inner = self.inner.lock().unwrap();
        inner.playing.retain(|p| p.id != info.id);
        inner.playing.push(info);
        self.push(&inner);
    }

    pub fn game_stopped(&self, id: &str) {
        let mut inner = self.inner.lock().unwrap();
        if !inner.playing.iter().any(|p| p.id == id) {
            return;
        }
        inner.playing.retain(|p| p.id != id);
        self.push(&inner);
    }

    pub fn dispose(&self) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(rpc) = inner.rpc.take() {
            rpc.stop();
        }
        inner.enabled = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_and_game_activity() {
        let menu = build_activity("wardrobe", None, true, "1.1.0", 5_000, "ru");
        assert_eq!(menu["details"], "В гардеробе");
        assert_eq!(menu["state"], "Chald Launcher 1.1.0");
        assert_eq!(menu["timestamps"]["start"], 5);

        let game = Playing { id: "a".into(), name: "Моя сборка".into(), mc_version: "1.20.1".into(), loader: "fabric".into(), since_ms: 9_000 };
        let shown = build_activity("home", Some(&game), true, "1.1.0", 0, "ru");
        assert_eq!(shown["details"], "Играет в «Моя сборка»");
        assert_eq!(shown["state"], "Minecraft 1.20.1 · Fabric");
        let hidden = build_activity("home", Some(&game), false, "1.1.0", 0, "en");
        assert_eq!(hidden["details"], "Playing Minecraft");
        let vanilla = Playing { loader: "vanilla".into(), ..game };
        assert_eq!(build_activity("home", Some(&vanilla), true, "1.1.0", 0, "xx")["state"], "Minecraft 1.20.1");
    }

    #[test]
    fn every_locale_has_its_own_discord_text() {
        let game = Playing { id: "a".into(), name: "Pack".into(), mc_version: "1.20.1".into(), loader: "fabric".into(), since_ms: 0 };
        let cases = [
            ("uk", "Налаштовує моди", "Грає в «Pack»", "Завантажити лаунчер"),
            ("uz", "Modlarni sozlamoqda", "«Pack» o‘ynamoqda", "Launcherni yuklab olish"),
            ("ky", "Моддорду тууралап жатат", "«Pack» ойноп жатат", "Лаунчерди жүктөө"),
            ("az", "Modları tənzimləyir", "«Pack» oynayır", "Launçeri yüklə"),
            ("tr", "Modları düzenliyor", "“Pack” oynuyor", "Launcher’ı indir"),
            ("de", "Verwaltet Mods", "Spielt „Pack“", "Launcher herunterladen"),
            ("es", "Configurando mods", "Jugando a «Pack»", "Descargar launcher"),
            ("fr", "Gestion des mods", "Joue à « Pack »", "Télécharger le launcher"),
        ];
        for (lang, mods, playing, download) in cases {
            for page in PAGES {
                let details = build_activity(page, None, true, "1.1.0", 0, lang)["details"].as_str().unwrap().to_string();
                assert_ne!(details, page_label("ru", page), "Russian status leaked for {lang}/{page}");
                assert_ne!(details, page_label("en", page), "English status leaked for {lang}/{page}");
            }
            assert_eq!(build_activity("mods", None, true, "1.1.0", 0, lang)["details"], mods, "lang={lang}");
            assert_eq!(build_activity("home", Some(&game), true, "1.1.0", 0, lang)["details"], playing, "lang={lang}");
            assert_eq!(build_activity("home", None, true, "1.1.0", 0, lang)["buttons"][0]["label"], download, "lang={lang}");
        }
    }

    #[test]
    fn russian_keeps_its_discord_text() {
        let menu = build_activity("mods", None, true, "1.1.0", 0, "ru");
        assert_eq!(menu["details"], "Настраивает моды");
        assert_eq!(menu["buttons"][0]["label"], "Скачать лаунчер");
        let game = Playing { id: "a".into(), name: "Pack".into(), mc_version: "1.20.1".into(), loader: "fabric".into(), since_ms: 0 };
        assert_eq!(build_activity("home", Some(&game), true, "1.1.0", 0, "ru")["details"], "Играет в «Pack»");
    }

    #[test]
    fn page_names_are_validated() {
        let service = PresenceService::new();
        assert!(service.set_page("friends").is_ok());
        assert!(service.set_page("../etc").is_err());
    }
}
