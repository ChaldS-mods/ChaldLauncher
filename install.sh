#!/usr/bin/env bash
set -euo pipefail

# ============================================================
#  ChaldLauncher — ОФЛАЙН установщик для Linux (Ubuntu 24.04 x64)
#
#  Как использовать:
#    1. Положи этот скрипт в ОДНУ папку с файлом chaldlauncher-ubuntu-24.04-x64
#    2. Запусти:  ./install.sh   (или: bash install.sh)
#
#  Ничего не скачивается: берётся только файл из этой же папки.
# ============================================================

APP_NAME="ChaldLauncher"
PAYLOAD_NAME="chaldlauncher-ubuntu-24.04-x64"
PASSWORD_FLAG="--password-store=gnome-libsecret"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
PAYLOAD="${SCRIPT_DIR}/${PAYLOAD_NAME}"

INSTALL_DIR="${HOME}/.local/share/${APP_NAME}"
APPIMAGE="${INSTALL_DIR}/${APP_NAME}.AppImage"
DESKTOP_DIR="${HOME}/.local/share/applications"
DESKTOP_FILE="${DESKTOP_DIR}/${APP_NAME}.desktop"
BIN_DIR="${HOME}/.local/bin"
WRAPPER="${BIN_DIR}/chaldlauncher"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BOLD='\033[1m'; NC='\033[0m'
ok()   { printf '%b\n' "${GREEN}[ok]${NC}    $*" >&2; }
warn() { printf '%b\n' "${YELLOW}[warn]${NC}  $*" >&2; }
fail() { printf '%b\n' "${RED}[fail]${NC}  $*" >&2; exit 1; }
step() { printf '%b\n' "\n${BOLD}==>${NC} $*" >&2; }

[[ -f "${PAYLOAD}" ]] || fail "Не найден ${PAYLOAD_NAME} рядом со скриптом.\nПоложи install.sh и ${PAYLOAD_NAME} в одну папку.\nОжидаемый путь: ${PAYLOAD}"

step "Установка ChaldLauncher (без загрузки из сети)"
ok "Локальный файл: ${PAYLOAD}"

mkdir -p "${INSTALL_DIR}" "${DESKTOP_DIR}" "${BIN_DIR}"

# --- 1. Старую версию сохраняем, чтобы можно было откатиться ---
step "Резервная копия текущего лаунчера"
if [[ -f "${APPIMAGE}" ]]; then
    BACKUP="${APPIMAGE}.bak.$(date +%Y%m%d-%H%M%S)"
    cp -p -- "${APPIMAGE}" "${BACKUP}"
    ok "Старый AppImage сохранён: ${BACKUP}"
else
    warn "Ранее установленный лаунчер не найден — устанавливаю заново"
fi

# --- 2. Копируем бинарник на место ---
step "Установка бинарника"
cp -- "${PAYLOAD}" "${APPIMAGE}"
chmod 755 -- "${APPIMAGE}"
ok "Установлен: ${APPIMAGE}"

# --- 3. Заменяем ярлык в меню приложений ---
step "Обновление ярлыка"
cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Type=Application
Name=ChaldLauncher
Comment=Minecraft Launcher by Chald Studio (local build)
Exec=${APPIMAGE} ${PASSWORD_FLAG}
Icon=ChaldLauncher
Terminal=false
Categories=Game;
StartupWMClass=ChaldLauncher
Keywords=minecraft;launcher;mods;
EOF
chmod 644 -- "${DESKTOP_FILE}"
ok "Ярлык заменён: ${DESKTOP_FILE}"
ok "Флаг сохранён: ${PASSWORD_FLAG}"

# --- 4. Копия ярлыка на рабочий стол (если он есть) ---
for desktop in "${HOME}/Desktop" "${HOME}/Рабочий стол"; do
    if [[ -d "${desktop}" ]]; then
        cp -- "${DESKTOP_FILE}" "${desktop}/${APP_NAME}.desktop"
        chmod 755 -- "${desktop}/${APP_NAME}.desktop"
        ok "Ярлык на рабочем столе: ${desktop}/${APP_NAME}.desktop"
    fi
done

# --- 5. Команда chaldlauncher в терминале ---
cat > "${WRAPPER}" <<EOF
#!/usr/bin/env bash
exec "${APPIMAGE}" ${PASSWORD_FLAG} "\$@"
EOF
chmod 755 -- "${WRAPPER}"
ok "Создана команда: ${WRAPPER}"

# --- 6. Обновляем кэши, если утилиты доступны ---
if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${DESKTOP_DIR}" >/dev/null 2>&1 || warn "Не удалось обновить кэш .desktop"
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" >/dev/null 2>&1 || warn "Не удалось обновить кэш иконок"
fi

step "Готово"
printf '  Ярлык:    %s\n  Приложение: %s\n  Команда:  chaldlauncher\n' "${DESKTOP_FILE}" "${APPIMAGE}" >&2
