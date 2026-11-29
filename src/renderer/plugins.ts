/**
 * Chald Studio plugin host.
 *
 * Launcher plugins are Studio projects of the `launcher` template. Their `index.js` is evaluated
 * in the renderer with a real `api` object: tabs, pages, commands, events, scoped storage and
 * navigation all work. Plugins can be installed from .js / .studio.json / .zip in Settings.
 */

import { useSyncExternalStore } from 'react';
import type { StudioProject } from '../shared/studio';
import { call, on } from './api';
import { useStore, type Page } from './store';

const PROJECTS_KEY = 'chald-studio-projects-v1';
const ENABLED_KEY = 'chald-studio-plugins-v1';
const STORAGE_PREFIX = 'chald-plugin-data:';
const MAX_FILES = 80;
const MAX_FILE_BYTES = 200000;

export interface PluginView {
  id: string;
  /** set by the host from the plugin manifest, used to build a unique navigation key */
  pluginId?: string;
  title: string;
  icon: string;
  html: string;
  onMount?: (root: HTMLElement) => void;
}

export interface PluginCommand {
  id: string;
  title: string;
  run: () => void;
}

export interface PluginLog {
  pluginId: string;
  text: string;
  at: number;
}

export interface LoadedPlugin {
  /** Studio project id (stable link to the source project) */
  projectId: string;
  id: string;
  name: string;
  version: string;
  error: string | null;
  tabs: PluginView[];
  pages: PluginView[];
  commands: PluginCommand[];
  deactivate: (() => void) | null;
}

export interface PluginsState {
  plugins: LoadedPlugin[];
  enabled: string[];
  logs: PluginLog[];
}

export interface PluginStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  clear(): void;
  keys(): string[];
}

export interface PluginApi {
  log: (...args: unknown[]) => void;
  notify: (text: string) => void;
  registerTab: (view: PluginView) => () => void;
  registerPage: (view: PluginView) => () => void;
  registerCommand: (command: PluginCommand) => () => void;
  /** Subscribe to a launcher event ('game:status', 'game:log', 'auth:changed', 'page', 'settings', 'instance') or to events from other plugins. */
  on: (event: string, handler: (payload: unknown) => void) => () => void;
  off: (event: string, handler: (payload: unknown) => void) => void;
  /** Emit a custom event to every loaded plugin. */
  emit: (event: string, payload?: unknown) => void;
  /** Per-plugin localStorage, isolated by plugin id. */
  storage: PluginStorage;
  /** Navigate the launcher to any standard page. */
  navigate: (page: Page) => void;
  /** Open a page previously registered with registerPage(). */
  openPage: (viewId: string) => void;
  /** Read-only snapshot of the launcher state. */
  getState: () => Record<string, unknown>;
  manifest: Record<string, unknown>;
  version: string;
}

let state: PluginsState = { plugins: [], enabled: [], logs: [] };
const listeners = new Set<() => void>();
const eventHandlers = new Map<string, Map<string, Set<(payload: unknown) => void>>>();
let launcherEventsWired = false;

function emit(next: PluginsState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function subscribePlugins(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getPluginsState(): PluginsState {
  return state;
}

export function usePlugins(): PluginsState {
  return useSyncExternalStore(subscribePlugins, getPluginsState, getPluginsState);
}

function readArray(key: string): unknown[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeArray(key: string, value: unknown[]): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function isProject(value: unknown): value is StudioProject {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<StudioProject>;
  return typeof p.id === 'string'
    && typeof p.name === 'string'
    && typeof p.template === 'string'
    && !!p.files
    && typeof p.files === 'object'
    && Object.values(p.files).every((v) => typeof v === 'string');
}

function studioProjects(): StudioProject[] {
  return readArray(PROJECTS_KEY).filter(isProject);
}

/** Studio projects of the launcher-plugin template, for the Plugins page. */
export function launcherProjects(): StudioProject[] {
  return studioProjects().filter((p) => p.template === 'launcher');
}

/** No saved preference yet: every launcher plugin is enabled by default. */
function readEnabled(projects: StudioProject[]): Set<string> {
  try {
    const raw = localStorage.getItem(ENABLED_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
    }
  } catch {
    /* fall through to defaults */
  }
  return new Set(projects.filter((p) => p.template === 'launcher').map((p) => p.id));
}

function format(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function pushLog(pluginId: string, text: string): void {
  emit({ ...state, logs: [...state.logs, { pluginId, text, at: Date.now() }].slice(-500) });
}

function subscribeEvent(pluginId: string, event: string, handler: (payload: unknown) => void): () => void {
  let byEvent = eventHandlers.get(pluginId);
  if (!byEvent) {
    byEvent = new Map();
    eventHandlers.set(pluginId, byEvent);
  }
  let handlers = byEvent.get(event);
  if (!handlers) {
    handlers = new Set();
    byEvent.set(event, handlers);
  }
  handlers.add(handler);
  return () => {
    handlers!.delete(handler);
    if (handlers!.size === 0) byEvent!.delete(event);
    if (byEvent!.size === 0) eventHandlers.delete(pluginId);
  };
}

function unsubscribeEvent(pluginId: string, event: string, handler: (payload: unknown) => void): void {
  const handlers = eventHandlers.get(pluginId)?.get(event);
  if (!handlers) return;
  handlers.delete(handler);
  if (!handlers.size) eventHandlers.get(pluginId)?.delete(event);
}

function emitEvent(pluginId: string, event: string, payload: unknown): void {
  for (const [id, byEvent] of eventHandlers) {
    const handlers = byEvent.get(event);
    if (!handlers) continue;
    for (const handler of [...handlers]) {
      try {
        handler(payload);
      } catch (e) {
        pushLog(id, `Ошибка обработчика события «${event}»: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  void pluginId;
}

/** Bridge real launcher events into the plugin event bus once per renderer session. */
function wireLauncherEvents(): void {
  if (launcherEventsWired || typeof window === 'undefined' || !window.chald) return;
  launcherEventsWired = true;
  try {
    on('game:status', (payload) => emitEvent('launcher', 'game:status', payload));
    on('game:log', (payload) => emitEvent('launcher', 'game:log', payload));
    on('auth:changed', (payload) => emitEvent('launcher', 'auth:changed', payload));
  } catch {
    /* plugins still have their own events when the bridge is unavailable */
  }

  useStore.subscribe((next, prev) => {
    if (next.page !== prev.page || next.pluginPageId !== prev.pluginPageId) {
      emitEvent('launcher', 'page', { page: next.page, pluginPageId: next.pluginPageId });
    }
    if (next.settings !== prev.settings) emitEvent('launcher', 'settings', next.settings);
    if (next.selectedId !== prev.selectedId) emitEvent('launcher', 'instance', { id: next.selectedId });
  });
}

function normalizeView(view: PluginView, kind: string): PluginView {
  if (!view || typeof view !== 'object') throw new Error(`${kind}: ожидался объект`);
  if (typeof view.id !== 'string' || !view.id) throw new Error(`${kind}: нужен id`);
  if (typeof view.title !== 'string' || !view.title) throw new Error(`${kind}: нужен title`);
  if (typeof view.html !== 'string') throw new Error(`${kind}: нужен html`);
  return {
    id: view.id,
    title: view.title,
    icon: typeof view.icon === 'string' ? view.icon : 'puzzle',
    html: view.html,
    onMount: typeof view.onMount === 'function' ? view.onMount : undefined,
  };
}

function pluginBody(source: string): string {
  const code = source.trim();
  // `export default` may appear after top-level declarations in a plugin file.
  const exported = code.replace(/\bexport\s+default\s*/, 'return ');
  if (exported !== code) return exported;
  if (/\bmodule\.exports\s*=/.test(code) || /^\s*return\b/.test(code)) return code;
  return 'return ' + code;
}

/** Supports `export default {...}` and `module.exports = {...}` plugin files. */
function pluginSource(source: string, api: PluginApi): Record<string, unknown> {
  if (!source.trim()) throw new Error('Пустой index.js');
  // CSP in Electron allows 'unsafe-eval' precisely for these user-authored local plugins.
  const factory = new Function('api', 'module', 'exports', `'use strict';\n${pluginBody(source)}\n`) as (
    api: PluginApi,
    module: { exports: Record<string, unknown> },
    exports: Record<string, unknown>,
  ) => unknown;
  const mod = { exports: {} as Record<string, unknown> };
  const returned = factory(api, mod, mod.exports);
  const candidate = returned && typeof returned === 'object' ? returned : mod.exports;
  if (!candidate || typeof candidate !== 'object') throw new Error('Плагин должен экспортировать объект через export default');
  return candidate as Record<string, unknown>;
}

/** Syntax/load check used by the Studio build panel; does not execute plugin code. */
export function validatePluginSource(source: string): string[] {
  if (!source.trim()) return ['Плагин: пустой index.js'];
  try {
    new Function('api', 'module', 'exports', `'use strict';\n${pluginBody(source)}\n`);
    return ['Плагин синтаксически корректен и будет загружен в лаунчер'];
  } catch (e) {
    return ['Ошибка JS в index.js: ' + (e instanceof Error ? e.message : String(e))];
  }
}

function pluginStorage(pluginId: string): PluginStorage {
  const key = (name: string) => `${STORAGE_PREFIX}${pluginId}:${name}`;
  return {
    get: (name) => {
      try { return localStorage.getItem(key(name)); } catch { return null; }
    },
    set: (name, value) => {
      try { localStorage.setItem(key(name), String(value)); } catch { /* private mode */ }
    },
    remove: (name) => {
      try { localStorage.removeItem(key(name)); } catch { /* private mode */ }
    },
    clear: () => {
      try {
        const prefix = `${STORAGE_PREFIX}${pluginId}:`;
        for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
      } catch { /* private mode */ }
    },
    keys: () => {
      try {
        const prefix = `${STORAGE_PREFIX}${pluginId}:`;
        return Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
      } catch { return []; }
    },
  };
}

function pluginStateSnapshot(): Record<string, unknown> {
  const s = useStore.getState();
  return {
    page: s.page,
    pluginPageId: s.pluginPageId,
    settings: s.settings,
    info: s.info,
    selectedId: s.selectedId,
    developerMode: s.settings?.developerMode === true,
  };
}

/** Reload all enabled plugins from Studio projects. Called on startup and after Studio saves. */
export function reloadPlugins(): void {
  for (const plugin of state.plugins) {
    try {
      plugin.deactivate?.();
    } catch {
      /* a broken plugin must not block the reload */
    }
  }
  eventHandlers.clear();
  wireLauncherEvents();

  const projects = studioProjects();
  const enabled = readEnabled(projects);
  const plugins: LoadedPlugin[] = [];
  const logs: PluginLog[] = [];
  const log = (pluginId: string, text: string) => {
    logs.push({ pluginId, text, at: Date.now() });
  };

  for (const project of projects) {
    if (project.template !== 'launcher' || !enabled.has(project.id)) continue;
    let manifest: Record<string, unknown> = {};
    try {
      manifest = JSON.parse(project.files['plugin.json'] ?? '{}') as Record<string, unknown>;
    } catch {
      /* reported below as an error */
    }
    const entry: LoadedPlugin = {
      projectId: project.id,
      id: typeof manifest.id === 'string' && manifest.id ? manifest.id : project.id,
      name: typeof manifest.name === 'string' && manifest.name ? manifest.name : project.name,
      version: typeof manifest.version === 'string' && manifest.version ? manifest.version : '0.1.0',
      error: null,
      tabs: [],
      pages: [],
      commands: [],
      deactivate: null,
    };

    const api: PluginApi = {
      log: (...args) => log(entry.id, args.map(format).join(' ')),
      notify: (text) => { useStore.getState().toast('info', String(text)); },
      registerTab: (view) => {
        const normalized = { ...normalizeView(view, 'registerTab'), pluginId: entry.id };
        entry.tabs.push(normalized);
        return () => { entry.tabs = entry.tabs.filter((v) => v !== normalized); };
      },
      registerPage: (view) => {
        const normalized = { ...normalizeView(view, 'registerPage'), pluginId: entry.id };
        entry.pages.push(normalized);
        return () => { entry.pages = entry.pages.filter((v) => v !== normalized); };
      },
      registerCommand: (command) => {
        if (!command || typeof command.id !== 'string' || typeof command.title !== 'string' || typeof command.run !== 'function') {
          throw new Error('registerCommand: нужны id, title и run()');
        }
        entry.commands.push(command);
        return () => { entry.commands = entry.commands.filter((c) => c !== command); };
      },
      on: (event, handler) => {
        if (typeof event !== 'string' || !event || typeof handler !== 'function') throw new Error('on: нужны event и handler');
        return subscribeEvent(entry.id, event, handler);
      },
      off: (event, handler) => unsubscribeEvent(entry.id, event, handler),
      emit: (event, payload) => emitEvent(entry.id, event, payload),
      storage: pluginStorage(entry.id),
      navigate: (page) => useStore.getState().go(page),
      openPage: (viewId) => useStore.getState().goPluginPage(`plugin:${entry.id}:${viewId}`),
      getState: pluginStateSnapshot,
      manifest,
      version: typeof manifest.apiVersion === 'number' || typeof manifest.apiVersion === 'string'
        ? String(manifest.apiVersion)
        : '1',
    };

    try {
      const module = pluginSource(project.files['index.js'] ?? '', api);
      if (typeof module.activate === 'function') {
        (module.activate as (api: PluginApi) => void)(api);
      }
      if (typeof module.deactivate === 'function') {
        entry.deactivate = module.deactivate as () => void;
      }
      log(entry.id, `Загружен ${entry.name} v${entry.version}`);
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e);
      log(entry.id, 'Ошибка загрузки: ' + entry.error);
    }
    plugins.push(entry);
  }

  emit({ plugins, enabled: [...enabled], logs });
}

export function setPluginEnabled(projectId: string, enabled: boolean): void {
  const next = new Set(state.enabled);
  if (enabled) next.add(projectId);
  else next.delete(projectId);
  try {
    localStorage.setItem(ENABLED_KEY, JSON.stringify([...next]));
  } catch {
    /* storage may be unavailable; the toggle still applies for this session */
  }
  reloadPlugins();
}

export function isPluginEnabled(projectId: string): boolean {
  return state.enabled.includes(projectId);
}

// ── Installation ────────────────────────────────────────────────────────────────

export interface PluginInstallResult {
  project: StudioProject;
  warnings: string[];
}

function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function safeId(value: unknown): string {
  const raw = typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) : '';
  return raw || `plugin-${Date.now().toString(36)}`;
}

function sanitizeFiles(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Некорректные файлы плагина');
  const out: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(input as Record<string, unknown>)) {
    if (typeof content !== 'string' || content.length > MAX_FILE_BYTES) throw new Error(`Слишком большой файл: ${rawPath}`);
    const parts = rawPath.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
    if (!parts.length || parts.some((p) => p === '..' || p.startsWith('.')) || parts.join('/').length > 300) {
      throw new Error(`Недопустимый путь файла: ${rawPath}`);
    }
    out[parts.join('/')] = content;
    if (Object.keys(out).length > MAX_FILES) throw new Error('Слишком много файлов в плагине');
  }
  return out;
}

function flattenFiles(files: Record<string, string>): Record<string, string> {
  if ('index.js' in files) return files;
  const roots = new Set(Object.keys(files).map((p) => p.split('/')[0]!).filter(Boolean));
  if (roots.size !== 1 || Object.keys(files).some((p) => !p.includes('/'))) return files;
  const root = [...roots][0]! + '/';
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) out[path.startsWith(root) ? path.slice(root.length) : path] = content;
  return out;
}

function readManifest(source: string | undefined): Record<string, unknown> {
  if (!source) return {};
  const parsed: unknown = JSON.parse(source);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

function makeProject(name: string, files: Record<string, string>, manifest: Record<string, unknown>, preferId?: string): StudioProject {
  const source = sanitizeFiles(files);
  const js = source['index.js'];
  if (typeof js !== 'string' || !js.trim()) throw new Error('В плагине нет index.js');
  const issues = validatePluginSource(js);
  if (issues.some((line) => line.startsWith('Ошибка') || line.includes('пустой'))) throw new Error(issues[0]!);

  const now = Date.now();
  const used = new Set(studioProjects().map((p) => p.id));
  const wanted = safeId(preferId ?? manifest.id);
  const id = used.has(wanted) ? `${wanted}-${newId().slice(0, 4)}` : wanted;
  const pluginManifest = {
    version: '0.1.0',
    apiVersion: 1,
    main: 'index.js',
    ...manifest,
    id,
    name,
  };
  const prepared: Record<string, string> = {
    'README.md': `# ${name}\n\nПлагин ChaldLauncher, установленный из файла.\n`,
    ...source,
    'plugin.json': JSON.stringify(pluginManifest, null, 2),
  };
  return { id, name, template: 'launcher', createdAt: now, updatedAt: now, files: prepared };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Installs a .js, .studio.json or .zip plugin and makes it available to the host immediately. */
export async function installPluginFile(file: File): Promise<PluginInstallResult> {
  const name = file.name.toLowerCase();
  const baseName = file.name.replace(/\.(js|studio\.json|zip)$/i, '') || 'plugin';

  if (name.endsWith('.js')) {
    const source = await file.text();
    const project = makeProject(baseName, { 'index.js': source }, {});
    addInstalledPlugin(project);
    return { project, warnings: [] };
  }

  if (name.endsWith('.studio.json')) {
    const parsed: unknown = JSON.parse(await file.text());
    if (!isProject(parsed)) throw new Error('Некорректный Studio-проект');
    if (!('index.js' in parsed.files)) throw new Error('В проекте нет index.js');
    const manifest = readManifest(parsed.files['plugin.json']);
    const project = makeProject(manifest.name?.toString() || parsed.name, parsed.files, manifest, parsed.id);
    addInstalledPlugin(project);
    return { project, warnings: [] };
  }

  if (name.endsWith('.zip')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await call('plugin:installZip', { fileName: file.name, data: bytesToBase64(bytes) });
    const files = flattenFiles(result.files);
    if (!('index.js' in files)) throw new Error('В ZIP нет index.js');
    const manifest = readManifest(files['plugin.json']);
    const project = makeProject(manifest.name?.toString() || baseName, files, manifest, manifest.id?.toString());
    addInstalledPlugin(project);
    return { project, warnings: result.warnings };
  }

  throw new Error('Поддерживаются файлы .js, .studio.json и .zip');
}

/** Adds or replaces a plugin project in the shared Studio storage. */
export function addInstalledPlugin(project: StudioProject): void {
  const next = [project, ...studioProjects().filter((p) => p.id !== project.id)];
  writeArray(PROJECTS_KEY, next);
  reloadPlugins();
}

export function removeInstalledPlugin(projectId: string): void {
  writeArray(PROJECTS_KEY, studioProjects().filter((p) => p.id !== projectId));
  try {
    const raw = localStorage.getItem(ENABLED_KEY);
    if (raw) {
      const enabled = (JSON.parse(raw) as unknown[]).filter((x): x is string => typeof x === 'string' && x !== projectId);
      localStorage.setItem(ENABLED_KEY, JSON.stringify(enabled));
    }
    const prefix = `${STORAGE_PREFIX}${projectId}:`;
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
  } catch {
    /* storage may be unavailable */
  }
  reloadPlugins();
}

/** All installed launcher plugins (independent of enabled state). */
export function listInstalledPlugins(): StudioProject[] {
  return launcherProjects();
}
