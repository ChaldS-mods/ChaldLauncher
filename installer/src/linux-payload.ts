import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PayloadHeader } from './payload';

/** Linux payload: a ready-made AppImage plus a small meta.json next to it (no .chpk container). */
export const LINUX_EXE = 'ChaldLauncher.AppImage';
export const LINUX_ICON = 'icon.png';
export const LINUX_MARKER = '.chald-install.json';
export const LINUX_UNINSTALL = 'uninstall.sh';
export const LINUX_PASSWORD_FLAG = '--password-store=gnome-libsecret';

interface LinuxPayloadMeta {
  version: string;
  productName: string;
  publisher: string;
  appId: string;
  size: number;
}

export async function readLinuxHeader(file: string): Promise<PayloadHeader> {
  const metaFile = path.join(path.dirname(file), 'meta.json');
  let raw: LinuxPayloadMeta;
  try {
    raw = JSON.parse(await fs.promises.readFile(metaFile, 'utf8')) as LinuxPayloadMeta;
  } catch {
    throw new Error('В установщике нет meta.json — пересоберите AppImage установщика.');
  }
  for (const key of ['version', 'productName', 'publisher', 'appId'] as const) {
    const value = raw[key];
    if (typeof value !== 'string' || !value || value.length > 128) throw new Error(`Файл установщика повреждён (meta.${key}).`);
  }
  if (!Number.isSafeInteger(raw.size) || raw.size <= 0) throw new Error('Файл установщика повреждён (meta.size).');
  const actual = (await fs.promises.stat(file)).size;
  if (actual !== raw.size) throw new Error('AppImage внутри установщика повреждён. Пересоберите установщик.');
  return {
    meta: {
      version: raw.version,
      productName: raw.productName,
      publisher: raw.publisher,
      appId: raw.appId,
      exe: LINUX_EXE,
    },
    files: [],
    totalSize: actual,
  };
}

export function defaultLinuxInstallDir(meta: { productName: string }, env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
    ? env.XDG_DATA_HOME
    : path.join(os.homedir(), '.local', 'share');
  return path.join(base, meta.productName);
}

export function readLinuxMarker(dir: string): { version: string } | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, LINUX_MARKER), 'utf8')) as { version?: unknown };
    return typeof j.version === 'string' ? { version: j.version } : null;
  } catch {
    return null;
  }
}

/** The default install directory is the only place we consider an existing Linux install. */
export function findLinuxInstall(meta: { productName: string }, env: NodeJS.ProcessEnv = process.env): { dir: string; version: string } | null {
  const dir = defaultLinuxInstallDir(meta, env);
  const marker = readLinuxMarker(dir);
  return marker ? { dir, version: marker.version } : null;
}

function sh(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildLinuxUninstallScript(productName: string, installDir: string, env: NodeJS.ProcessEnv = process.env): string {
  const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
    ? env.XDG_DATA_HOME
    : path.join(os.homedir(), '.local', 'share');
  const applications = path.join(dataHome, 'applications', `${productName}.desktop`);
  const bin = env.XDG_BIN_HOME && path.isAbsolute(env.XDG_BIN_HOME)
    ? env.XDG_BIN_HOME
    : path.join(os.homedir(), '.local', 'bin');
  const wrapper = path.join(bin, 'chaldlauncher');
  const desktops = [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Рабочий стол')]
    .map((dir) => path.join(dir, `${productName}.desktop`));
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `DIR=${sh(installDir)}`,
    `if [[ ! -f "$DIR/${LINUX_MARKER}" ]]; then echo "Это не установка ${productName}." >&2; exit 1; fi`,
    `rm -f -- ${sh(applications)} ${sh(wrapper)}`,
    ...desktops.map((file) => `rm -f -- ${sh(file)}`),
    'rm -rf -- "$DIR"',
    `echo "${productName} удалён."`,
    '',
  ].join('\n');
}

/** .desktop values may contain spaces and quotes; wrap them in double quotes when needed. */
function desktopValue(value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return /[\s;"\\]/.test(value) ? `"${escaped}"` : escaped;
}

export function desktopEntry(meta: { productName: string; publisher: string }, exePath: string, installDir: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${meta.productName}`,
    `Comment=Minecraft Launcher by ${meta.publisher}`,
    `Exec=${desktopValue(exePath)} ${LINUX_PASSWORD_FLAG}`,
    `Icon=${desktopValue(path.join(installDir, LINUX_ICON))}`,
    'Terminal=false',
    'Categories=Game;',
    `StartupWMClass=${meta.productName}`,
    'Keywords=minecraft;launcher;mods;',
    '',
  ].join('\n');
}
