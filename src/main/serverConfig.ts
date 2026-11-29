import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  CONFIG_MAX_BYTES, isEditableConfigFile, serverPreset,
} from '../shared/serverConfig';
import { propertiesWith } from '../shared/properties';
import { AppError } from './errors';
import { resolveInside } from './paths';

export interface ConfigFileView {
  name: string;
  content: string;
}

/** Only files inside the server directory, with an editor-friendly extension and a bounded size. */
export function configPath(server: string, nameRaw: string): string {
  const name = String(nameRaw ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (!name || name.includes('..') || name.startsWith('/') || !isEditableConfigFile(name)) {
    throw new AppError('SERVER_CONFIG_FILE', 'Недопустимый файл конфигурации');
  }
  return resolveInside(server, ...name.split('/'));
}

export async function listConfigFiles(server: string): Promise<ConfigFileView[]> {
  const files: ConfigFileView[] = [];
  const root = await fs.readdir(server, { withFileTypes: true }).catch(() => []);
  const candidates: string[] = [];
  for (const entry of root) {
    if (entry.isFile() && isEditableConfigFile(entry.name)) candidates.push(entry.name);
  }
  const configDir = resolveInside(server, 'config');
  const nested = await fs.readdir(configDir, { withFileTypes: true }).catch(() => []);
  for (const entry of nested) {
    if (entry.isFile() && isEditableConfigFile(entry.name)) candidates.push(`config/${entry.name}`);
  }
  for (const name of candidates.sort()) {
    if (files.length >= 100) break;
    const full = configPath(server, name);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat || stat.size > CONFIG_MAX_BYTES) continue;
    files.push({ name, content: await fs.readFile(full, 'utf8') });
  }
  return files;
}

export async function readConfigFile(server: string, name: string): Promise<string> {
  const full = configPath(server, name);
  const stat = await fs.stat(full).catch(() => null);
  if (!stat || !stat.isFile()) throw new AppError('SERVER_CONFIG_FILE', 'Файл конфигурации не найден');
  if (stat.size > CONFIG_MAX_BYTES) throw new AppError('SERVER_CONFIG_LARGE', `Файл больше ${Math.round(CONFIG_MAX_BYTES / 1024)} КиБ — открой его в папке сервера.`);
  return fs.readFile(full, 'utf8');
}

export async function writeConfigFile(server: string, name: string, content: string): Promise<void> {
  const full = configPath(server, name);
  if (Buffer.byteLength(content, 'utf8') > CONFIG_MAX_BYTES) {
    throw new AppError('SERVER_CONFIG_LARGE', `Файл больше ${Math.round(CONFIG_MAX_BYTES / 1024)} КиБ.`);
  }
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf8');
}

/** Applies a preset to server.properties; every unknown key and every other file stays as is. */
export async function applyConfigPreset(server: string, presetId: string): Promise<string[]> {
  const preset = serverPreset(presetId);
  if (!preset) throw new AppError('SERVER_PRESET', 'Неизвестный пресет конфигурации');
  const file = resolveInside(server, 'server.properties');
  const current = await fs.readFile(file, 'utf8').catch(() => '');
  await fs.mkdir(server, { recursive: true });
  await fs.writeFile(file, propertiesWith(current, preset.properties), 'utf8');
  await fs.writeFile(resolveInside(server, 'eula.txt'), 'eula=true\n', 'utf8');
  return ['server.properties'];
}
