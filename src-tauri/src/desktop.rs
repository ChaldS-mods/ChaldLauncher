use std::ffi::{OsStr, OsString};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::errors::{AppError, AppResult};

/// Variables exported by the AppImage runtime and the linuxdeploy GTK hook.
/// They point inside the mounted image; system helpers inherit them and then
/// pick the bundled (older) GLib/GTK, e.g. `gio open` dies with
/// `symbol lookup error: gio: undefined symbol: g_unix_mount_entry_get_options`.
const APP_IMAGE_VARS: &[&str] = &[
    "APPIMAGE",
    "APPDIR",
    "ARGV0",
    "OWD",
    "CHROME_DESKTOP",
    "GIO_MODULE_DIR",
    "GSETTINGS_SCHEMA_DIR",
    "GI_TYPELIB_PATH",
    "GTK_DATA_PREFIX",
    "GTK_THEME",
    "GTK_EXE_PREFIX",
    "GTK_PATH",
    "GTK_IM_MODULE_FILE",
    "GDK_PIXBUF_MODULE_FILE",
];

/// Path-list variables: entries pointing into the image are dropped, the rest
/// (the user's own paths) are preserved.
const PATH_LIST_VARS: &[&str] = &[
    "PATH",
    "LD_LIBRARY_PATH",
    "XDG_DATA_DIRS",
    "XDG_CONFIG_DIRS",
    "GIO_EXTRA_MODULES",
];

fn from_image(value: &OsStr, app_dir: &OsStr) -> bool {
    let value = value.to_string_lossy();
    let dir = app_dir.to_string_lossy();
    (!dir.is_empty() && value.starts_with(dir.as_ref())) || value.contains("/.mount_")
}

fn sanitize_env<I>(vars: I, app_dir: &OsStr) -> Vec<(OsString, OsString)>
where
    I: IntoIterator<Item = (OsString, OsString)>,
{
    if app_dir.is_empty() {
        return vars.into_iter().collect();
    }
    vars.into_iter()
        .filter_map(|(key, value)| {
            let name = key.to_string_lossy();
            if PATH_LIST_VARS.iter().any(|v| *v == name) {
                let kept: Vec<std::path::PathBuf> = std::env::split_paths(&value)
                    .filter(|p| !from_image(p.as_os_str(), app_dir))
                    .collect();
                if kept.is_empty() {
                    return None;
                }
                return std::env::join_paths(kept).ok().map(|joined| (key, joined));
            }
            if APP_IMAGE_VARS.iter().any(|v| *v == name) || from_image(&value, app_dir) {
                return None;
            }
            Some((key, value))
        })
        .collect()
}

fn desktop_env() -> Vec<(OsString, OsString)> {
    let app_dir = std::env::var_os("APPDIR")
        .or_else(|| std::env::var_os("APPIMAGE"))
        .unwrap_or_default();
    sanitize_env(std::env::vars_os(), &app_dir)
}

struct Opener {
    program: &'static str,
    args: &'static [&'static str],
}

/// Desktop portals first: they respect the user's default handler.
const OPENERS: &[Opener] = &[
    Opener { program: "xdg-open", args: &[] },
    Opener { program: "gio", args: &["open"] },
    Opener { program: "kde-open6", args: &[] },
    Opener { program: "kde-open5", args: &[] },
    Opener { program: "kde-open", args: &[] },
    Opener { program: "gnome-open", args: &[] },
];

/// Last resort when no desktop handler is configured: ask a file manager directly.
const FOLDER_OPENERS: &[Opener] = &[
    Opener { program: "dolphin", args: &[] },
    Opener { program: "nautilus", args: &[] },
    Opener { program: "thunar", args: &[] },
    Opener { program: "pcmanfm", args: &[] },
    Opener { program: "caja", args: &[] },
    Opener { program: "nemo", args: &[] },
];

/// Spawn a launcher and give a broken one a chance to report failure. A launcher
/// that is still alive is treated as handed off (some file managers don't exit).
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn launch(target: &OsStr, folder: bool) -> AppResult<()> {
    let env = desktop_env();
    let mut candidates: Vec<&Opener> = OPENERS.iter().collect();
    if folder {
        candidates.extend(FOLDER_OPENERS.iter());
    }
    let mut last_error = String::new();
    for opener in candidates {
        let mut command = Command::new(opener.program);
        command.args(opener.args).arg(target);
        command.env_clear().envs(env.iter().cloned());
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        match command.spawn() {
            Ok(mut child) => {
                let deadline = Instant::now() + Duration::from_millis(400);
                loop {
                    match child.try_wait() {
                        Ok(Some(status)) if status.success() => return Ok(()),
                        Ok(Some(status)) => {
                            last_error = format!("{}: {status}", opener.program);
                            break;
                        }
                        Ok(None) => {
                            if Instant::now() >= deadline {
                                return Ok(());
                            }
                            std::thread::sleep(Duration::from_millis(20));
                        }
                        Err(e) => {
                            last_error = format!("{}: {e}", opener.program);
                            break;
                        }
                    }
                }
            }
            Err(e) => last_error = format!("{}: {e}", opener.program),
        }
    }
    Err(AppError::new(
        "OPEN_FAILED",
        format!("Не удалось открыть {}: {}", Path::new(target).display(), last_error),
    ))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn launch(target: &OsStr, _folder: bool) -> AppResult<()> {
    open::that(target).map_err(|e| AppError::new("OPEN_FAILED", e.to_string()))
}

/// Open a URL, a minecraft URI or any other target with the desktop handler.
pub fn open(target: impl AsRef<OsStr>) -> AppResult<()> {
    launch(target.as_ref(), false)
}

/// Open a local folder in the file manager, with fallbacks for unconfigured desktops.
pub fn open_folder(path: impl AsRef<Path>) -> AppResult<()> {
    launch(path.as_ref().as_os_str(), true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(items: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        items.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))).collect()
    }

    fn names(v: &[(OsString, OsString)]) -> Vec<String> {
        v.iter().map(|(k, _)| k.to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn keeps_the_environment_when_not_running_from_an_image() {
        let input = vars(&[("APPIMAGE", ""), ("PATH", "/usr/bin"), ("HOME", "/home/user")]);
        let out = sanitize_env(input, OsStr::new(""));
        assert_eq!(names(&out), ["APPIMAGE", "PATH", "HOME"]);
    }

    #[test]
    fn strips_app_image_variables_and_paths() {
        let input = vars(&[
            ("APPDIR", "/tmp/.mount_chald123"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_chald123/usr/lib:/opt/my/lib"),
            ("PATH", "/tmp/.mount_chald123/usr/bin:/usr/bin"),
            ("GIO_MODULE_DIR", "/tmp/.mount_chald123/usr/lib/gio/modules"),
            ("GSETTINGS_SCHEMA_DIR", "/tmp/.mount_chald123/usr/share/glib-2.0/schemas"),
            ("HOME", "/home/user"),
        ]);
        let out = sanitize_env(input, OsStr::new("/tmp/.mount_chald123"));
        assert_eq!(names(&out), ["LD_LIBRARY_PATH", "PATH", "HOME"]);
        assert_eq!(out[0].1, "/opt/my/lib");
        assert_eq!(out[1].1, "/usr/bin");
    }

    #[test]
    fn drops_a_path_variable_that_only_points_into_the_image() {
        let input = vars(&[
            ("XDG_DATA_DIRS", "/tmp/.mount_chald123/usr/share"),
            ("GIO_MODULE_DIR", "/tmp/.mount_chald123/usr/lib/gio/modules"),
        ]);
        let out = sanitize_env(input, OsStr::new("/tmp/.mount_chald123"));
        assert!(out.is_empty());
    }
}
