//! Улучшения: правки инстанса, которые применяются без запуска игры.
//!
//! «Буст ФПС» меняет `options.txt` (настройки самой игры) и записывает в
//! `.chald-fps-boost.json` рядом с `instance.json`, что было раньше. По этой записи
//! настройки можно вернуть: только те, которые с тех пор не менял игрок.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::errors::{AppError, AppResult};

const OPTIONS_FILE: &str = "options.txt";
const STATE_FILE: &str = ".chald-fps-boost.json";

/// Как правило меняет значение.
#[derive(Clone, Copy)]
enum Kind {
    /// Ровно это значение.
    Fixed(&'static str),
    /// Число не больше предела.
    Cap(f64),
    /// «Выключено» в том виде, в котором значение уже записано: `true` -> `false`, число -> `0`.
    Off,
}

struct Rule {
    key: &'static str,
    kind: Kind,
    /// Что записать, если опции в файле ещё нет (`None`: не трогать). Игра сама
    /// подставляет умолчания для недостающих строк, а неизвестные ключи пропускает,
    /// поэтому лишние для версии строки безвредны.
    missing: Option<&'static str>,
}

const RULES: &[Rule] = &[
    Rule { key: "renderDistance", kind: Kind::Cap(8.0), missing: Some("8") },
    Rule { key: "simulationDistance", kind: Kind::Cap(8.0), missing: Some("8") },
    Rule { key: "maxFps", kind: Kind::Fixed("260"), missing: Some("260") },
    Rule { key: "enableVsync", kind: Kind::Fixed("false"), missing: Some("false") },
    // `graphicsMode` (новые версии) и `fancyGraphics` (старые): ненужный версии ключ игра игнорирует
    Rule { key: "graphicsMode", kind: Kind::Off, missing: Some("0") },
    Rule { key: "fancyGraphics", kind: Kind::Off, missing: Some("false") },
    Rule { key: "ao", kind: Kind::Off, missing: None },
    Rule { key: "particles", kind: Kind::Fixed("2"), missing: Some("2") },
    Rule { key: "entityShadows", kind: Kind::Fixed("false"), missing: Some("false") },
    Rule { key: "entityDistanceScaling", kind: Kind::Cap(0.75), missing: Some("0.75") },
    Rule { key: "biomeBlendRadius", kind: Kind::Cap(1.0), missing: Some("1") },
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub key: String,
    /// `None`: строки не было
    pub old: Option<String>,
    pub new: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct BoostState {
    #[serde(default)]
    changes: Vec<Change>,
}

fn fmt_num(n: f64) -> String {
    format!("{n}")
}

fn is_quoted(v: &str) -> bool {
    v.starts_with('"')
}

/// Новое значение для опции или `None`, если трогать не нужно.
fn target(rule: &Rule, current: Option<&str>) -> Option<String> {
    let Some(cur) = current else {
        return rule.missing.map(str::to_string);
    };
    let cur = cur.trim();
    // значения в кавычках (строки новых версий) не угадываем
    if is_quoted(cur) {
        return None;
    }
    let want = match rule.kind {
        Kind::Fixed(v) => v.to_string(),
        Kind::Cap(max) => match cur.parse::<f64>() {
            Ok(n) if n > max => fmt_num(max),
            _ => return None,
        },
        Kind::Off => {
            if cur == "true" || cur == "false" {
                "false".to_string()
            } else if cur.parse::<f64>().is_ok() {
                "0".to_string()
            } else {
                return None;
            }
        }
    };
    if want == cur { None } else { Some(want) }
}

fn eol_of(content: &str) -> &'static str {
    if content.contains("\r\n") { "\r\n" } else { "\n" }
}

fn split_lines(content: &str) -> Vec<String> {
    content.lines().map(str::to_string).collect()
}

fn join_lines(lines: &[String], eol: &str) -> String {
    if lines.is_empty() {
        return String::new();
    }
    let mut out = lines.join(eol);
    out.push_str(eol);
    out
}

fn line_key(line: &str) -> Option<&str> {
    line.split_once(':').map(|(k, _)| k)
}

fn line_value(line: &str) -> &str {
    line.split_once(':').map(|(_, v)| v).unwrap_or("")
}

/// Применяет правила к тексту `options.txt`. Остальные строки остаются как были.
fn apply_rules(content: &str) -> (String, Vec<Change>) {
    let eol = eol_of(content);
    let mut lines = split_lines(content);
    let mut changes = Vec::new();
    for rule in RULES {
        let idx = lines.iter().position(|l| line_key(l) == Some(rule.key));
        let current = idx.map(|i| line_value(&lines[i]).to_string());
        let Some(new) = target(rule, current.as_deref()) else { continue };
        let line = format!("{}:{}", rule.key, new);
        match idx {
            Some(i) => lines[i] = line,
            None => lines.push(line),
        }
        changes.push(Change { key: rule.key.to_string(), old: current, new });
    }
    (join_lines(&lines, eol), changes)
}

/// Возвращает значения из записи, но только там, где игрок с тех пор ничего не менял.
fn revert_rules(content: &str, changes: &[Change]) -> (String, usize) {
    let eol = eol_of(content);
    let mut lines = split_lines(content);
    let mut restored = 0;
    for ch in changes {
        let Some(i) = lines.iter().position(|l| line_key(l) == Some(ch.key.as_str())) else { continue };
        if line_value(&lines[i]) != ch.new {
            continue;
        }
        match &ch.old {
            Some(old) => lines[i] = format!("{}:{}", ch.key, old),
            None => {
                lines.remove(i);
            }
        }
        restored += 1;
    }
    (join_lines(&lines, eol), restored)
}

fn write_atomic(path: &Path, text: &str) -> AppResult<()> {
    let tmp = path.with_extension("chald-tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn read_state(inst_dir: &Path) -> BoostState {
    fs::read(inst_dir.join(STATE_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_state(inst_dir: &Path, state: &BoostState) -> AppResult<()> {
    write_atomic(&inst_dir.join(STATE_FILE), &serde_json::to_string_pretty(state)?)
}

fn require_instance(inst_dir: &Path) -> AppResult<()> {
    if inst_dir.join("instance.json").is_file() {
        Ok(())
    } else {
        Err(AppError::new("INSTANCE_NOT_FOUND", "Инстанс не найден"))
    }
}

/// Применён ли буст и какие настройки он менял.
pub fn fps_status(inst_dir: &Path) -> AppResult<Value> {
    require_instance(inst_dir)?;
    let state = read_state(inst_dir);
    Ok(json!({
        "applied": !state.changes.is_empty(),
        "keys": state.changes.iter().map(|c| c.key.clone()).collect::<Vec<_>>(),
    }))
}

/// Применяет буст ФПС. Игра при этом не запускается; запущенную игру вызывающий код проверяет сам.
pub fn fps_apply(inst_dir: &Path, game_dir: &Path) -> AppResult<Value> {
    require_instance(inst_dir)?;
    fs::create_dir_all(game_dir)?;
    let options = game_dir.join(OPTIONS_FILE);
    let created = !options.is_file();
    let before = if created { String::new() } else { fs::read_to_string(&options)? };
    let (after, changes) = apply_rules(&before);

    if !changes.is_empty() {
        write_atomic(&options, &after)?;
        let mut state = read_state(inst_dir);
        for ch in &changes {
            // при повторном применении «как было» остаётся самым первым значением
            match state.changes.iter_mut().find(|c| c.key == ch.key) {
                Some(prev) => prev.new = ch.new.clone(),
                None => state.changes.push(ch.clone()),
            }
        }
        write_state(inst_dir, &state)?;
    }

    Ok(json!({
        "changed": changes.len(),
        "keys": changes.iter().map(|c| c.key.clone()).collect::<Vec<_>>(),
        "created": created && !changes.is_empty(),
    }))
}

/// Возвращает настройки, как были до буста (кроме тех, что игрок успел поменять сам).
pub fn fps_revert(inst_dir: &Path, game_dir: &Path) -> AppResult<Value> {
    require_instance(inst_dir)?;
    let state = read_state(inst_dir);
    let options = game_dir.join(OPTIONS_FILE);
    let mut restored = 0;
    if options.is_file() && !state.changes.is_empty() {
        let before = fs::read_to_string(&options)?;
        let (after, n) = revert_rules(&before, &state.changes);
        restored = n;
        if after != before {
            write_atomic(&options, &after)?;
        }
    }
    match fs::remove_file(inst_dir.join(STATE_FILE)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    Ok(json!({ "restored": restored }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn val<'a>(text: &'a str, key: &str) -> Option<&'a str> {
        text.lines().find(|l| line_key(l) == Some(key)).map(line_value)
    }

    #[test]
    fn fresh_file_gets_all_defaults_without_ao() {
        let (out, changes) = apply_rules("");
        assert_eq!(val(&out, "renderDistance"), Some("8"));
        assert_eq!(val(&out, "maxFps"), Some("260"));
        assert_eq!(val(&out, "enableVsync"), Some("false"));
        assert_eq!(val(&out, "graphicsMode"), Some("0"));
        assert_eq!(val(&out, "ao"), None);
        assert!(changes.iter().all(|c| c.old.is_none()));
        assert!(out.ends_with('\n'));
    }

    #[test]
    fn existing_values_change_and_others_stay() {
        let src = "version:3465\nrenderDistance:16\nmaxFps:60\nenableVsync:true\nparticles:0\nfancyGraphics:true\nao:true\nlang:ru_ru\n";
        let (out, changes) = apply_rules(src);
        assert_eq!(val(&out, "renderDistance"), Some("8"));
        assert_eq!(val(&out, "maxFps"), Some("260"));
        assert_eq!(val(&out, "enableVsync"), Some("false"));
        assert_eq!(val(&out, "particles"), Some("2"));
        assert_eq!(val(&out, "fancyGraphics"), Some("false"));
        assert_eq!(val(&out, "ao"), Some("false"));
        assert_eq!(val(&out, "lang"), Some("ru_ru"));
        assert_eq!(val(&out, "version"), Some("3465"));
        let rd = changes.iter().find(|c| c.key == "renderDistance").unwrap();
        assert_eq!(rd.old.as_deref(), Some("16"));
    }

    #[test]
    fn lower_distance_is_kept() {
        let (out, _) = apply_rules("renderDistance:6\nsimulationDistance:5\n");
        assert_eq!(val(&out, "renderDistance"), Some("6"));
        assert_eq!(val(&out, "simulationDistance"), Some("5"));
    }

    #[test]
    fn old_numeric_ao_and_quoted_values() {
        let (out, _) = apply_rules("ao:2\ngraphicsMode:\"fast\"\nentityDistanceScaling:1.0\n");
        assert_eq!(val(&out, "ao"), Some("0"));
        assert_eq!(val(&out, "graphicsMode"), Some("\"fast\""));
        assert_eq!(val(&out, "entityDistanceScaling"), Some("0.75"));
    }

    #[test]
    fn second_run_changes_nothing() {
        let (once, _) = apply_rules("renderDistance:16\nmaxFps:30\n");
        let (twice, changes) = apply_rules(&once);
        assert_eq!(once, twice);
        assert!(changes.is_empty());
    }

    #[test]
    fn crlf_is_preserved() {
        let (out, _) = apply_rules("renderDistance:16\r\nlang:en_us\r\n");
        assert!(out.contains("renderDistance:8\r\n"));
        assert!(!out.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn revert_restores_old_and_respects_user_edits() {
        let src = "renderDistance:16\nmaxFps:60\n";
        let (boosted, changes) = apply_rules(src);
        // игрок после буста сам поставил maxFps:144
        let edited = boosted.replace("maxFps:260", "maxFps:144");
        let (back, n) = revert_rules(&edited, &changes);
        assert_eq!(val(&back, "renderDistance"), Some("16"));
        assert_eq!(val(&back, "maxFps"), Some("144"));
        assert!(n >= 1);
        // строки, которых раньше не было, убираются
        assert_eq!(val(&back, "enableVsync"), None);
    }

    fn temp_instance(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("chald-improve-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".minecraft")).unwrap();
        fs::write(dir.join("instance.json"), "{}").unwrap();
        dir
    }

    #[test]
    fn apply_and_revert_on_disk() {
        let inst = temp_instance("disk");
        let game = inst.join(".minecraft");
        fs::write(game.join(OPTIONS_FILE), "renderDistance:20\nmaxFps:60\n").unwrap();

        assert_eq!(fps_status(&inst).unwrap()["applied"], false);
        let r = fps_apply(&inst, &game).unwrap();
        assert!(r["changed"].as_u64().unwrap() > 0);
        assert_eq!(r["created"], false);
        assert_eq!(fps_status(&inst).unwrap()["applied"], true);
        let txt = fs::read_to_string(game.join(OPTIONS_FILE)).unwrap();
        assert_eq!(val(&txt, "renderDistance"), Some("8"));

        // повторное применение не затирает исходное значение
        fps_apply(&inst, &game).unwrap();
        fps_revert(&inst, &game).unwrap();
        let txt = fs::read_to_string(game.join(OPTIONS_FILE)).unwrap();
        assert_eq!(val(&txt, "renderDistance"), Some("20"));
        assert_eq!(val(&txt, "maxFps"), Some("60"));
        assert_eq!(fps_status(&inst).unwrap()["applied"], false);
        let _ = fs::remove_dir_all(&inst);
    }

    #[test]
    fn works_before_first_launch() {
        let inst = temp_instance("fresh");
        let game = inst.join(".minecraft");
        let r = fps_apply(&inst, &game).unwrap();
        assert_eq!(r["created"], true);
        assert!(game.join(OPTIONS_FILE).is_file());
        fps_revert(&inst, &game).unwrap();
        // файл остаётся, но без наших строк
        let txt = fs::read_to_string(game.join(OPTIONS_FILE)).unwrap();
        assert!(txt.trim().is_empty());
        let _ = fs::remove_dir_all(&inst);
    }

    #[test]
    fn rejects_missing_instance() {
        let dir = std::env::temp_dir().join(format!("chald-improve-none-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(fps_apply(&dir, &dir.join(".minecraft")).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
