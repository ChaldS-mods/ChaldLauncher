//! Launcher crash reports: sent to the Chald server only when the user turned it on.
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::crash_scrub::scrub;
use crate::errors::{AppError, AppResult};

const URL: &str = "https://chaldserver.dynmap.xyz/chaldfriends/v1/crash";

fn panic_file(data: &Path) -> PathBuf {
    data.join("crash-reports").join("panic.txt")
}

/// A panic cannot be sent while the process is dying: it is saved and sent on the next start.
pub fn install_panic_hook(data: PathBuf) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let file = panic_file(&data);
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let trace = std::backtrace::Backtrace::force_capture();
        let _ = std::fs::write(&file, format!("{info}\n{trace}"));
        previous(info);
    }));
}

async fn post(kind: &str, message: &str, stack: &str) -> AppResult<()> {
    let body = json!({
        "kind": kind,
        "message": scrub(message, 500),
        "stack": scrub(stack, 8000),
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
    });
    let (status, _) = crate::net::request_json_raw("POST", URL, Some(&body), None, "Crash report").await?;
    if (200..300).contains(&status) {
        Ok(())
    } else {
        Err(AppError::new("CRASH_SEND", format!("Сервер ответил {status}")))
    }
}

pub async fn send(arg: &Value) -> AppResult<Value> {
    let text = |key: &str| arg.get(key).and_then(Value::as_str).unwrap_or("");
    post("ui", text("message"), text("stack")).await?;
    Ok(json!({ "ok": true }))
}

/// Sends the saved panic, if any. The file stays until the server accepts it.
pub async fn flush(data: &Path) -> AppResult<Value> {
    let file = panic_file(data);
    if let Ok(text) = std::fs::read_to_string(&file) {
        post("panic", text.lines().take(2).collect::<Vec<_>>().join(" ").as_str(), &text).await?;
        let _ = std::fs::remove_file(&file);
    }
    Ok(json!({ "ok": true }))
}
