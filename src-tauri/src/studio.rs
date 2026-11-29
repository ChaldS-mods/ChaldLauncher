//! Chald Studio сборка: записать проект в <dataDir>/studio, скачать реальные API-зависимости
//! и скомпилировать локальным JDK. То же поведение, что у `studio:build` в Electron.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde_json::{json, Value};
use zip::ZipArchive;

use crate::errors::{AppError, AppResult};
use crate::net;
use crate::paths;
use crate::state::AppState;

fn as_str<'a>(arg: &'a Value, key: &str) -> AppResult<&'a str> {
    arg.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("INVALID_ARGS", format!("Некорректное поле {key}")))
}

fn tool_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base.to_string()
    }
}

/// `javaPath` в настройках указывает на `java`; берём соседний `javac`/`jar`, иначе PATH.
fn jdk_tool(java_path: &str, tool: &str) -> String {
    if !java_path.trim().is_empty() {
        if let Some(parent) = Path::new(java_path).parent() {
            let candidate = parent.join(tool_name(tool));
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    tool_name(tool)
}

fn collect_java(dir: &Path, out: &mut Vec<PathBuf>) -> AppResult<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "build" || name == "node_modules" {
            continue;
        }
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_java(&path, out)?;
        } else if name.ends_with(".java") {
            out.push(path);
        }
    }
    Ok(())
}

fn run(tool: &str, args: &[String], cwd: &Path) -> (i32, String) {
    match Command::new(tool).args(args).current_dir(cwd).output() {
        Ok(output) => {
            let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
            text.push_str(&String::from_utf8_lossy(&output.stderr));
            (output.status.code().unwrap_or(-1), text)
        }
        Err(e) => (-1, e.to_string()),
    }
}

fn push_lines(output: &mut Vec<String>, text: &str) {
    for line in text.lines() {
        if !line.trim().is_empty() {
            output.push(line.trim_end().to_string());
        }
    }
}

fn slug(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(28)
        .collect();
    if s.is_empty() {
        "project".to_string()
    } else {
        s
    }
}

/// (file name, official Maven URL, human label) — mirrors `studioDependencies` in `src/shared/studio.ts`.
fn dependency_urls(template: &str) -> Vec<(&'static str, &'static str, &'static str)> {
    match template {
        "fabric" => vec![
            (
                "fabric-loader-0.20.1.jar",
                "https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.20.1/fabric-loader-0.20.1.jar",
                "Fabric Loader API",
            ),
            (
                "slf4j-api-2.0.17.jar",
                "https://repo1.maven.org/maven2/org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar",
                "SLF4J API",
            ),
        ],
        "quilt" => vec![
            (
                "quilt-loader-0.30.2.jar",
                "https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-loader/0.30.2/quilt-loader-0.30.2.jar",
                "Quilt Loader API",
            ),
            (
                "slf4j-api-2.0.17.jar",
                "https://repo1.maven.org/maven2/org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar",
                "SLF4J API",
            ),
        ],
        "forge" => vec![
            (
                "forge-1.21.1-52.0.29-universal.jar",
                "https://maven.minecraftforge.net/net/minecraftforge/forge/1.21.1-52.0.29/forge-1.21.1-52.0.29-universal.jar",
                "Forge API",
            ),
            (
                "javafmllanguage-1.20.1-47.1.7.jar",
                "https://maven.neoforged.net/releases/net/neoforged/javafmllanguage/1.20.1-47.1.7/javafmllanguage-1.20.1-47.1.7.jar",
                "Forge FML annotations",
            ),
            (
                "log4j-api-2.23.1.jar",
                "https://repo1.maven.org/maven2/org/apache/logging/log4j/log4j-api/2.23.1/log4j-api-2.23.1.jar",
                "Log4j API",
            ),
        ],
        "neoforge" => vec![
            (
                "neoforge-21.1.194-universal.jar",
                "https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.194/neoforge-21.1.194-universal.jar",
                "NeoForge API",
            ),
            (
                "log4j-api-2.23.1.jar",
                "https://repo1.maven.org/maven2/org/apache/logging/log4j/log4j-api/2.23.1/log4j-api-2.23.1.jar",
                "Log4j API",
            ),
        ],
        "bukkit" => vec![(
            "paper-api-1.21.1-R0.1.jar",
            "https://repo.papermc.io/repository/maven-public/io/papermc/paper/paper-api/1.21.1-R0.1-SNAPSHOT/paper-api-1.21.1-R0.1-20250328.161643-128.jar",
            "Paper API",
        )],
        "velocity" => vec![(
            "velocity-api-3.4.0.jar",
            "https://repo.papermc.io/repository/maven-public/com/velocitypowered/velocity-api/3.4.0/velocity-api-3.4.0.jar",
            "Velocity API",
        )],
        "bungee" => vec![(
            "bungeecord-api-1.21-R0.4.jar",
            "https://repo.papermc.io/repository/maven-public/net/md-5/bungeecord-api/1.21-R0.4/bungeecord-api-1.21-R0.4.jar",
            "BungeeCord API",
        )],
        _ => Vec::new(),
    }
}

/// NeoForge publishes @Mod only in its NeoGradle userdev output, not in a plain Maven jar.
fn compat_sources(template: &str) -> Vec<(&'static str, &'static str)> {
    if template != "neoforge" {
        return Vec::new();
    }
    vec![(
        "net/neoforged/fml/common/Mod.java",
        "package net.neoforged.fml.common;\n\
         import java.lang.annotation.ElementType;\n\
         import java.lang.annotation.Retention;\n\
         import java.lang.annotation.RetentionPolicy;\n\
         import java.lang.annotation.Target;\n\
         @Retention(RetentionPolicy.RUNTIME)\n\
         @Target(ElementType.TYPE)\n\
         public @interface Mod {\n\
           String value();\n\
         }\n",
    )]
}

async fn ensure_dependencies(
    data_dir: &Path,
    template: &str,
    root: &Path,
    output: &mut Vec<String>,
) -> AppResult<Vec<PathBuf>> {
    let deps = dependency_urls(template);
    if deps.is_empty() {
        return Ok(Vec::new());
    }

    let cache = data_dir.join("studio").join("deps");
    fs::create_dir_all(&cache)?;
    let mut jars = Vec::new();
    for (file, url, label) in deps {
        let dest = cache.join(file);
        if !dest.is_file() {
            let (_, bytes) = net::get_bytes(url, &format!("Chald Studio: {label}"), 80 * 1024 * 1024).await?;
            fs::write(&dest, &bytes)?;
        }
        jars.push(dest);
    }
    output.push(format!(
        "Зависимости: {} реальных API-jar из Maven",
        jars.len()
    ));

    for (rel, source) in compat_sources(template) {
        let target = paths::resolve_inside(root, &[&format!(".studio-compat/{rel}")])?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(target, source)?;
    }
    Ok(jars)
}

pub async fn build(state: &AppState, arg: &Value) -> AppResult<Value> {
    let started = Instant::now();
    let id = as_str(arg, "id")?;
    if id.is_empty()
        || id.len() > 64
        || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(AppError::new("INVALID_ARGS", "Некорректный ID проекта"));
    }
    let name = as_str(arg, "name")?;
    let template = as_str(arg, "template")?;
    let mode = as_str(arg, "mode")?;
    if mode != "compile" && mode != "package" {
        return Err(AppError::new("INVALID_ARGS", "Неизвестный режим сборки"));
    }

    let root = state.data_dir.join("studio").join(id);
    if root.exists() {
        fs::remove_dir_all(&root)?;
    }
    fs::create_dir_all(&root)?;

    let files = arg
        .get("files")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::new("INVALID_ARGS", "Некорректное поле files"))?;

    let mut output: Vec<String> = Vec::new();
    let mut ok = true;
    for (rel, value) in files {
        let content = value
            .as_str()
            .ok_or_else(|| AppError::new("INVALID_ARGS", format!("Некорректное содержимое {rel}")))?;
        let target = paths::resolve_inside(&root, &[rel])?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&target, content)?;
        if rel.ends_with(".json") {
            if let Err(e) = serde_json::from_str::<Value>(content) {
                output.push(format!("Ошибка JSON в {rel}: {e}"));
                ok = false;
            }
        }
    }

    let settings = state.settings.get()?;
    let jars = match ensure_dependencies(&state.data_dir, template, &root, &mut output).await {
        Ok(jars) => jars,
        Err(e) => {
            output.push(format!("Не удалось получить зависимости: {e}"));
            ok = false;
            Vec::new()
        }
    };
    let dependencies_ready = jars.len() == dependency_urls(template).len();
    if !dependencies_ready {
        ok = false;
    }

    let mut sources = Vec::new();
    collect_java(&root, &mut sources)?;
    sources.sort();

    let mut artifact: Option<String> = None;

    if !sources.is_empty() {
        output.push(format!(
            "Компиляция: {} Java-файл(ов) с реальными API-зависимостями",
            sources.len()
        ));
        let classes = root.join("build").join("classes");
        fs::create_dir_all(&classes)?;
        let javac = jdk_tool(&settings.java_path, "javac");
        let delimiter = if cfg!(windows) { ";" } else { ":" };
        let classpath = jars
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(delimiter);
        let mut args = vec![
            "-encoding".to_string(),
            "UTF-8".to_string(),
            // Third-party API jars may ship annotation processors built for a newer JDK.
            "-proc:none".to_string(),
            "-d".to_string(),
            classes.to_string_lossy().into_owned(),
        ];
        if !classpath.is_empty() {
            args.push("-cp".to_string());
            args.push(classpath);
        }
        for source in &sources {
            args.push(source.to_string_lossy().into_owned());
        }
        let (code, text) = run(&javac, &args, &root);
        push_lines(&mut output, &text);
        ok = code == 0 && dependencies_ready;
        output.push(if ok {
            "Компиляция завершена успешно".to_string()
        } else {
            format!("Компиляция прервана (код {code})")
        });

        if ok && mode == "package" {
            let jar_name = format!("{}.jar", slug(name));
            let jar_path = root.join("build").join(&jar_name);
            let jar = jdk_tool(&settings.java_path, "jar");
            let args = vec![
                "cf".to_string(),
                jar_path.to_string_lossy().into_owned(),
                "-C".to_string(),
                classes.to_string_lossy().into_owned(),
                ".".to_string(),
            ];
            let (code, text) = run(&jar, &args, &root);
            push_lines(&mut output, &text);
            if code == 0 {
                artifact = Some(format!("studio/{id}/build/{jar_name}"));
                output.push(format!("Готовый JAR: {}", artifact.as_ref().unwrap()));
            } else {
                ok = false;
                output.push(format!("Не удалось собрать JAR (код {code})"));
            }
        }
    } else {
        match template {
            "launcher" => {
                output.push("Плагин ChaldLauncher: манифест и исходники записаны".to_string());
                output.push("После сохранения проекта плагин загружается в лаунчер — открой вкладку «Плагины»".to_string());
            }
            "resourcepack" => {
                output.push("Ресурспак: JSON проверен. Сожми папку проекта в ZIP для Minecraft.".to_string());
                if mode == "package" {
                    artifact = Some(format!("studio/{id}"));
                    output.push(format!("Папка проекта: {}", artifact.as_ref().unwrap()));
                }
            }
            _ => output.push("В проекте нет Java-файлов — компиляция не требуется".to_string()),
        }
    }

    Ok(json!({
        "ok": ok,
        "output": output,
        "artifact": artifact,
        "durationMs": started.elapsed().as_millis(),
    }))
}

/// Reads a user-picked .zip plugin and returns safe UTF-8 files (no path traversal, no binaries).
pub fn install_zip(_state: &AppState, arg: &Value) -> AppResult<Value> {
    let file_name = as_str(arg, "fileName")?;
    if !file_name.to_lowercase().ends_with(".zip") || file_name.contains('/') || file_name.contains('\\') {
        return Err(AppError::new("INVALID_ARGS", "Нужен ZIP-файл"));
    }
    let data = as_str(arg, "data")?;
    if data.is_empty() || data.len() > 12 * 1024 * 1024 {
        return Err(AppError::new("INVALID_ARGS", "Некорректный размер ZIP"));
    }
    let bytes = BASE64
        .decode(data)
        .map_err(|e| AppError::new("INVALID_ARGS", format!("Некорректный ZIP: {e}")))?;

    let mut archive = ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| AppError::new("INVALID_ZIP", format!("Не удалось открыть ZIP: {e}")))?;

    let mut files = serde_json::Map::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut total = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::new("INVALID_ZIP", format!("Ошибка ZIP: {e}")))?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name().replace('\\', "/");
        let parts: Vec<&str> = raw_name
            .split('/')
            .filter(|p| !p.is_empty() && *p != ".")
            .collect();
        let name = parts.join("/");
        if name.is_empty()
            || parts.iter().any(|p| *p == ".." || p.starts_with('.'))
            || parts.first().copied() == Some("__MACOSX")
            || name.len() > 300
        {
            warnings.push(format!("Пропущен небезопасный путь: {raw_name}"));
            continue;
        }
        let mut buf = Vec::new();
        if entry.read_to_end(&mut buf).is_err() {
            warnings.push(format!("Не удалось прочитать {name}"));
            continue;
        }
        if buf.len() > 200_000 || total + buf.len() > 4 * 1024 * 1024 || buf.contains(&0) {
            warnings.push(format!("Пропущен бинарный или слишком большой файл: {name}"));
            continue;
        }
        total += buf.len();
        let text = String::from_utf8_lossy(&buf).into_owned();
        files.insert(name, Value::String(text));
    }

    if files.is_empty() {
        return Err(AppError::new("EMPTY_PLUGIN_ZIP", "В ZIP нет текстовых файлов плагина"));
    }

    Ok(json!({
        "files": Value::Object(files),
        "warnings": warnings,
    }))
}
