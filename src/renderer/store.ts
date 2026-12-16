import { create } from 'zustand';
import type {
  AppInfo, AppSettings, AuthState, DeviceCodeInfo, InstanceView, ModrinthType, OpFiles, OpProgress, UpdateInfo,
} from '../shared/types';
import type { ModAudit } from '../shared/ipc';
import { arrangementAfterMove, arrangementAfterPin } from '../shared/instanceArrange';
import { ApiError, call, errMsg, on } from './api';
import { t } from './i18n';
import { headFromSkin } from './skinHead';

export type Page = 'home' | 'instances' | 'servers' | 'versions' | 'mods' | 'resourcepacks' | 'wardrobe' | 'friends' | 'profile' | 'support' | 'santa' | 'ai' | 'studio' | 'plugins' | 'modrinth' | 'console' | 'improvements' | 'mojang' | 'settings';
export interface Toast { id: number; kind: 'ok' | 'error' | 'info'; text: string }
export type RepairReason = 'crash' | 'missing_mod' | 'incompatibility';
export interface RepairOffer {
  instanceId: string;
  reason: RepairReason;
  details: string[];
  missingDeps: string[];
  /** Exact data from installed jar manifests (no network). */
  audit?: ModAudit;
}

/** Removes the guesswork: fills the repair menu with the same manifest facts NeoForge uses. */
async function withManifestAudit(offer: RepairOffer): Promise<RepairOffer> {
  const audit = await call('game:auditMods', { id: offer.instanceId }).catch(() => null);
  if (!audit || audit.ok) return { ...offer, audit: audit ?? undefined };
  const details = [...offer.details];
  const add = (text: string) => {
    if (details.length < 14 && !details.includes(text)) details.push(text);
  };
  for (const dep of audit.missing) {
    add(`Нет обязательного мода «${dep.modId}»${dep.versionRange ? ` ${dep.versionRange}` : ''} — требуется для ${dep.requiredBy ?? 'другого мода'}`);
  }
  for (const conflict of audit.conflicts) {
    add(`«${conflict.modId}» несовместим с «${conflict.conflictsWith}»${conflict.installedVersion ? ` ${conflict.installedVersion}` : ''}${conflict.versionRange ? ` (${conflict.versionRange})` : ''}`);
  }
  for (const dup of audit.duplicates) {
    add(`Несколько версий «${dup.modId}»: ${(dup.installed ?? []).map((v) => v.version).join(', ')}`);
  }
  for (const mismatch of audit.versionMismatches) {
    add(`«${mismatch.requiredBy}»: «${mismatch.modId}» ${mismatch.installedVersion ?? '?'} вне диапазона ${mismatch.versionRange ?? '*'}`);
  }
  const missingDeps = [...offer.missingDeps];
  for (const dep of audit.missing) {
    if (dep.modId && !missingDeps.includes(dep.modId)) missingDeps.push(dep.modId);
  }
  return { ...offer, details, missingDeps, audit };
}

function extractMissingDeps(lines: string[], tail: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (v: string | undefined | null) => {
    if (!v) return;
    const id = v.trim().toLowerCase().replace(/^['"`]+|['"`,.!:]+$/g, '');
    if (!id || id.length > 64 || seen.has(id)) return;
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) return;
    seen.add(id);
    out.push(id);
  };

  for (const line of lines) {
    // Fabric/Quilt: "requires version X of sodium, which is missing!"
    const ofMissing = line.match(/\bof\s+(?:mod\s+['"])?([a-zA-Z0-9_-]+)['"]?\s*,?\s+which is missing\b/i);
    if (ofMissing) add(ofMissing[1]);
  }

  // Forge/NeoForge: Mod ID: 'dep', ... Actual version: '[MISSING]'
  for (const m of tail.matchAll(/Mod ID:\s*['"]([^'"]+)['"][\s\S]{0,120}?Actual version:\s*['"]\[MISSING\]['"]/gi)) add(m[1]);
  // Simpler per-line Forge case
  for (const line of lines) {
    if (!/missing/i.test(line)) continue;
    const modId = line.match(/\bMod ID:\s*['"]([^'"]+)['"]/i);
    if (modId && /\[MISSING\]|Actual version/i.test(line)) add(modId[1]);
  }

  return out.slice(0, 10);
}

function analyzeCrash(logs: string[]): { reason: RepairReason; details: string[]; missingDeps: string[] } {
  const lines = logs.slice(-500);
  const tail = lines.join('\n');
  const details: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const text = raw.replace(/^[\s\-*\t>]+/, '').replace(/\s+/g, ' ').trim();
    if (!text || text.length < 4 || text.length > 260 || seen.has(text)) return;
    // skip very generic/noisy lines
    if (/^at [\w.$]+\(.*\)$/.test(text)) return;
    seen.add(text);
    details.push(text);
  };

  for (const line of lines) {
    if (/which is missing!?/i.test(line)) add(line);
    else if (/requires .* but .* (?:is )?missing/i.test(line)) add(line);
    else if (/could not find required mod/i.test(line)) add(line);
    else if (/unmet dependency/i.test(line)) add(line);
    else if (/missing( or unsupported)?( mandatory)? dependenc/i.test(line)) add(line);
    else if (/mod id:/i.test(line) && /missing/i.test(line)) add(line);
    else if (/requested by:/i.test(line) && /missing/i.test(line)) add(line);
    else if (/expected range:/i.test(line) && /actual version:.*missing/i.test(line)) add(line);
    else if (/\brequires\b/i.test(line) && /\b(mod|version|dependency|fabric|quilt|forge|neoforge)\b/i.test(line) && /\b(missing|not found|not installed|required|unsatisfied)\b/i.test(line)) add(line);
    else if (/(incompatible|wrong) (minecraft|mc) version|mod .*(?:is )?(?:for|built for) (?:minecraft|mc) \d|incompatible mod set|found conflicting mod|duplicate mod/i.test(line)) add(line);
  }

  let reason: RepairReason = 'crash';
  if (
    /missing( or unsupported)?( mandatory)? dependenc/i.test(tail) ||
    /which is missing!?/i.test(tail) ||
    /could not find required mod/i.test(tail) ||
    /unmet dependency/i.test(tail) ||
    /dependency .* (?:not found|missing|unsatisfied)/i.test(tail) ||
    (/\brequires\b/i.test(tail) && /\b(missing|not found|not installed|required)\b/i.test(tail))
  ) reason = 'missing_mod';
  else if (
    /incompatible mod/i.test(tail) ||
    /mixin apply.*failed/i.test(tail) ||
    /mixin.*(transformation|error|critical)/i.test(tail) ||
    /mod loading (?:has failed|failed|error)/i.test(tail) ||
    /duplicate mod/i.test(tail) ||
    /found conflicting mod/i.test(tail) ||
    /(incompatible|wrong) (minecraft|mc) version/i.test(tail) ||
    /mod .*(?:is )?(?:for|built for) (?:minecraft|mc) \d/i.test(tail) ||
    /mod loading (?:has )?failed/i.test(tail)
  ) reason = 'incompatibility';

  if (reason === 'incompatibility' && details.length === 0) {
    for (const line of lines) {
      if (/incompatible mod set!?/i.test(line) || /mod '.*' .*is incompatible/i.test(line) || /conflicting mod/i.test(line)) add(line);
    }
  }

  const missingDeps = reason === 'missing_mod' ? extractMissingDeps(lines, tail) : [];
  return { reason, details: details.slice(0, 8), missingDeps };
}

interface State {
  ready: boolean;
  info: AppInfo | null;
  settings: AppSettings | null;
  instances: InstanceView[];
  instancesLoaded: boolean;
  selectedId: string | null;
  page: Page;
  /** active page contributed by a launcher plugin (`plugin:<id>`), independent of `page` */
  pluginPageId: string | null;
  consoleTab: 'game' | 'network';
  modrinthType: ModrinthType;
  ops: Record<string, OpProgress>;
  /** per-file progress of running operations, by opId */
  opFiles: Record<string, OpFiles>;
  /** the operation whose download details panel is open */
  detailsOpId: string | null;
  openDetails(opId: string | null): void;
  logs: Record<string, string[]>;
  auth: AuthState | null;
  /** the account's head (face + second layer) as a PNG data URL, for the title bar; null = show the icon */
  headUrl: string | null;
  refreshHead(): Promise<void>;
  setHeadFromSkin(skinDataUrl: string): Promise<void>;
  deviceCode: DeviceCodeInfo | null;
  update: UpdateInfo | null;
  sysMemory: { totalMb: number; freeMb: number } | null;
  toasts: Toast[];
  wizard: { open: boolean; mcVersion: string | null };
  repairOffer: RepairOffer | null;
  /** Text queued for the AI chat input when the user asks Chaldi to fix a broken instance. */
  aiPrefill: string | null;
  setAiPrefill(text: string | null): void;

  init(): Promise<void>;
  go(page: Page, opts?: { consoleTab?: 'game' | 'network'; modrinthType?: ModrinthType }): void;
  goPluginPage(id: string | null): void;
  refreshInstances(): Promise<void>;
  /** Saves the instances menu order and pinned set, then adopts the list returned by the backend. */
  arrangeInstances(ids: string[], pinnedIds: string[]): Promise<void>;
  togglePin(id: string): Promise<void>;
  /** Drag a card onto another one; `after` drops below the target. */
  moveInstance(id: string, targetId: string, after: boolean): Promise<void>;
  select(id: string | null): void;
  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  toast(kind: Toast['kind'], text: string): void;
  dismissToast(id: number): void;
  openWizard(mcVersion?: string): void;
  closeWizard(): void;
  dismissRepair(): void;
  openRepair(instanceId: string): void;
  play(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  install(id: string): Promise<void>;
  cancelInstall(id: string): Promise<void>;
  login(method?: 'browser' | 'code'): Promise<void>;
  loginEly(username: string, password: string, totp?: string): Promise<void>;
  loginWait: 'browser' | null;
  setOffline(name: string): Promise<void>;
  setAccountMode(mode: AppSettings['accountMode']): Promise<void>;
  checkUpdate(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  refreshMemory(): Promise<void>;
  selected(): InstanceView | null;
}

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
let toastId = 0;
let initialized = false;

export const useStore = create<State>((set, get) => ({
  ready: false,
  info: null,
  settings: null,
  instances: [],
  instancesLoaded: false,
  selectedId: null,
  page: 'home',
  pluginPageId: null,
  consoleTab: 'game',
  modrinthType: 'mod',
  ops: {},
  opFiles: {},
  detailsOpId: null,
  openDetails(opId) {
    set({ detailsOpId: opId });
  },
  logs: {},
  auth: null,
  headUrl: null,
  deviceCode: null,
  loginWait: null,
  update: null,
  sysMemory: null,
  toasts: [],
  wizard: { open: false, mcVersion: null },
  repairOffer: null,
  aiPrefill: null,

  setAiPrefill(text) {
    set({ aiPrefill: text });
  },

  async init() {
    if (initialized) return;
    initialized = true;
    try {
      const [info, settings, auth] = await Promise.all([call('app:info'), call('settings:get'), call('auth:state')]);
      // Ensure «Главная» is never left hidden from an earlier patch.
      let nextSettings = settings;
      if (settings.hiddenPages?.includes('home')) {
        const hiddenPages = settings.hiddenPages.filter((p) => p !== 'home');
        nextSettings = { ...settings, hiddenPages };
        void get().saveSettings({ hiddenPages }).catch(() => undefined);
      }
      set({ info, settings: nextSettings, auth, selectedId: settings.lastInstanceId, page: 'home' });
      // Show cached head immediately (before network) so the avatar is not empty/Steve on boot.
      if (auth?.loggedIn && auth.mode === 'microsoft') {
        const key = `chald.head.${auth.uuid ?? auth.name ?? ''}`;
        try {
          const cached = localStorage.getItem(key);
          if (cached) set({ headUrl: cached });
        } catch { /* storage unavailable */ }
      }
      void get().refreshHead();
      await get().refreshInstances();
      const { instances, selectedId } = get();
      if (!instances.some((i) => i.id === selectedId)) set({ selectedId: instances[0]?.id ?? null });
      void get().refreshMemory();
      set({ ready: true });
    } catch (e) {
      initialized = false; // allow a retry from the boot screen
      throw e;
    }

    on('op:files', (f) => {
      set((s) => {
        // a late event of an operation that has already finished must not bring its panel back
        const op = s.ops[f.opId];
        if (op && op.status !== 'running') return s;
        return { opFiles: { ...s.opFiles, [f.opId]: f } };
      });
    });
    on('op:progress', (p) => {
      const first = p.kind === 'launch' && p.status === 'running' && !get().ops[p.opId];
      set((s) => ({ ops: { ...s.ops, [p.opId]: p } }));
      if (first) void get().refreshInstances();
      if (p.status !== 'running') {
        void get().refreshInstances();
        if (p.status === 'done' && p.kind === 'install' && !p.opId.startsWith('modrinth:')) get().toast('ok', 'OK');
        if (p.kind === 'update' && p.status === 'done') {
          void get().checkUpdate();
          get().toast('ok', p.label);
        }
        if (p.status === 'done' && p.kind === 'modpack') {
          get().toast('ok', p.label);
          if (p.instanceId) get().select(p.instanceId);
        }
        if (p.status === 'error') get().toast('error', p.message ?? p.label);
        const ttl = p.status === 'error' ? 12000 : 3500;
        setTimeout(() => set((s) => {
          const cur = s.ops[p.opId];
          if (!cur || cur.status === 'running') return s;
          const { [p.opId]: _drop, ...rest } = s.ops;
          const { [p.opId]: _files, ...restFiles } = s.opFiles;
          return { ops: rest, opFiles: restFiles, detailsOpId: s.detailsOpId === p.opId ? null : s.detailsOpId };
        }), ttl);
      }
    });
    on('game:status', (e) => {
      // The process state is the truth: a launch progress entry must never outlive it (no ghost "Остановить" button).
      set((st) => ({
        ops: Object.fromEntries(Object.entries(st.ops).filter(([, o]) => !(o.kind === 'launch' && o.instanceId === e.instanceId))),
      }));
      void get().refreshInstances();
      // Closing the game window by hand is a clean exit: no error toast and no repair offer.
      if (e.reason === 'manual') return;
      if (e.status === 'crashed') {
        get().toast('error', `exit ${e.exitCode ?? '?'}`);
      }
      if (e.status === 'crashed' || e.status === 'exited') {
        // Minecraft writes the useful part into crash-reports/latest.log, not into stdout.
        void (async () => {
          const disk = await call('game:crashLogs', { id: e.instanceId }).catch(() => [] as string[]);
          const offer = await withManifestAudit({ instanceId: e.instanceId, ...analyzeCrash([...(get().logs[e.instanceId] ?? []), ...disk]) });
          if (get().settings?.dontShowRepairMenu) return;
          if (e.status === 'crashed' || offer.reason !== 'crash' || offer.details.length > 0) {
            set({ repairOffer: offer });
          }
        })();
      }
    });
    on('game:log', (e) => {
      set((s) => {
        const prev = s.logs[e.instanceId] ?? [];
        const next = prev.length >= 3000 ? [...prev.slice(-2500), e.line] : [...prev, e.line];
        return { logs: { ...s.logs, [e.instanceId]: next } };
      });
    });
    on('auth:changed', (a) => {
      set({ auth: a, deviceCode: null });
      void get().refreshHead();
      void call('settings:get').then((settings) => set({ settings })).catch(() => undefined);
    });
    on('auth:deviceCode', (c) => set({ deviceCode: c }));

    if (get().settings?.checkUpdates) void get().checkUpdate();
    // a launcher that stays open for days still finds new versions (one small GitHub request per interval)
    setInterval(() => {
      if (get().settings?.checkUpdates && !get().update?.downloading) void get().checkUpdate();
    }, UPDATE_CHECK_INTERVAL_MS);
  },

  go(page, opts) {
    // Studio only exists in developer mode; ignore stale/programmatic navigation when it is off.
    if ((page === 'studio' || page === 'plugins') && get().settings?.developerMode !== true) return;
    // The temporary Santa page and the profile have no separate Discord status; report them as the main menu.
    void call('presence:page', page === 'santa' || page === 'profile' ? 'home' : page).catch(() => undefined);
    set({ page, pluginPageId: null, ...(opts?.consoleTab ? { consoleTab: opts.consoleTab } : {}), ...(opts?.modrinthType ? { modrinthType: opts.modrinthType } : {}) });
  },

  goPluginPage(id) {
    set({ pluginPageId: id });
  },

  async refreshInstances() {
    try {
      const instances = await call('instances:list');
      set({ instances, instancesLoaded: true });
    } catch (e) {
      get().toast('error', errMsg(e));
      set({ instancesLoaded: true });
    }
  },

  async arrangeInstances(ids, pinnedIds) {
    try {
      const instances = await call('instances:arrange', { ids, pinnedIds });
      set({ instances });
    } catch (e) {
      get().toast('error', errMsg(e));
      await get().refreshInstances();
    }
  },

  async togglePin(id) {
    const { instances } = get();
    const pinnedIds = instances.filter((i) => i.pinned && i.id !== id).map((i) => i.id);
    const pinned = !instances.some((i) => i.id === id && i.pinned);
    const a = arrangementAfterPin({ ids: instances.map((i) => i.id), pinnedIds }, id, pinned);
    await get().arrangeInstances(a.ids, a.pinnedIds);
  },

  async moveInstance(id, targetId, after) {
    const { instances } = get();
    const a = arrangementAfterMove(
      { ids: instances.map((i) => i.id), pinnedIds: instances.filter((i) => i.pinned).map((i) => i.id) },
      id, targetId, after,
    );
    if (!a) return;
    await get().arrangeInstances(a.ids, a.pinnedIds);
  },

  select(id) {
    set({ selectedId: id });
    void call('instances:select', { id }).catch(() => undefined);
  },

  async saveSettings(patch) {
    const next = await call('settings:set', patch);
    set({ settings: next, ...(next.dontShowRepairMenu ? { repairOffer: null } : {}) });
    return next;
  },

  async refreshHead() {
    const a = get().auth;
    if (!a?.loggedIn || a.mode !== 'microsoft') {
      set({ headUrl: null }); // offline mode has no skin to show
      return;
    }
    const key = `chald.head.${a.uuid ?? a.name ?? ''}`;
    // Always paint the cached head first so UI never waits on the network.
    if (!get().headUrl) {
      try { const c = localStorage.getItem(key); if (c) set({ headUrl: c }); } catch { /* storage unavailable */ }
    }
    try {
      const skin = await call('wardrobe:current');
      if (!skin) {
        // a successful answer without a skin: the account has none of its own, show the icon again
        set({ headUrl: null });
        try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
        return;
      }
      const url = await headFromSkin(skin.dataUrl);
      if (get().auth?.uuid !== a.uuid) return; // another account was selected meanwhile
      set({ headUrl: url });
      try { localStorage.setItem(key, url); } catch { /* storage unavailable */ }
    } catch {
      /* no network or no skin: keep the previous (cached) head or the icon */
    }
  },
  async setHeadFromSkin(skinDataUrl) {
    const a = get().auth;
    try {
      const url = await headFromSkin(skinDataUrl);
      set({ headUrl: url });
      try { localStorage.setItem(`chald.head.${a?.uuid ?? a?.name ?? ''}`, url); } catch { /* storage unavailable */ }
    } catch { /* keep the previous head */ }
  },
  toast(kind, text) {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }].slice(-4) }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 9000 : 4000);
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  openWizard(mcVersion) {
    set({ wizard: { open: true, mcVersion: mcVersion ?? null }, page: 'instances' });
  },
  closeWizard() {
    set({ wizard: { open: false, mcVersion: null } });
  },

  dismissRepair() {
    set({ repairOffer: null });
  },
  openRepair(instanceId) {
    if (get().settings?.dontShowRepairMenu) return;
    const logs = get().logs[instanceId] ?? [];
    void withManifestAudit({ instanceId, ...analyzeCrash(logs) }).then((offer) => {
      if (!get().settings?.dontShowRepairMenu) set({ repairOffer: offer });
    });
  },

  async play(id) {
    const opId = `launch:${id}`;
    set((s) => ({
      ops: {
        ...s.ops,
        [opId]: {
          opId,
          kind: 'launch',
          instanceId: id,
          label: 'Запуск…',
          fraction: null,
          status: 'running',
          message: null,
        },
      },
    }));
    try {
      await call('game:launch', { id });
    } catch (e) {
      set((s) => {
        const cur = s.ops[opId];
        if (!cur || cur.status !== 'running' || cur.instanceId !== id) return s;
        const { [opId]: _drop, ...rest } = s.ops;
        return { ops: rest };
      });
      get().toast('error', errMsg(e));
      if (e instanceof ApiError && e.code === 'AUTH_REQUIRED') get().go('settings');
    }
  },

  async stop(id) {
    try { await call('game:stop', { id }); } catch (e) { get().toast('error', errMsg(e)); }
  },

  async install(id) {
    try { await call('instances:install', { id }); } catch (e) { get().toast('error', errMsg(e)); }
    void get().refreshInstances();
  },

  async cancelInstall(id) {
    try { await call('instances:cancelInstall', { id }); } catch (e) { get().toast('error', errMsg(e)); }
  },

  async login(method = 'browser') {
    set({ loginWait: method === 'browser' ? 'browser' : null });
    try {
      await call('auth:login', { method });
      get().toast('ok', 'OK');
    } catch (e) {
      set({ deviceCode: null });
      if (e instanceof ApiError && e.code === 'AUTH_CANCELLED') return;
      get().toast(e instanceof ApiError && e.code === 'AUTH_NOT_CONFIGURED' ? 'info' : 'error', errMsg(e));
    } finally {
      set({ loginWait: null });
    }
  },

  async loginEly(username, password, totp) {
    const auth = await call('auth:loginEly', { username, password, totp });
    set({ auth, settings: await call('settings:get') });
    get().toast('ok', 'OK');
  },

  async setOffline(name) {
    const auth = await call('auth:setOffline', { name });
    set({ auth, settings: await call('settings:get') });
  },

  async setAccountMode(mode) {
    await get().saveSettings({ accountMode: mode });
    // Refresh auth locally as well as via `auth:changed`: a missed event must not
    // leave the account switcher stuck on the old mode until the launcher restarts.
    set({ auth: await call('auth:state') });
  },

  async checkUpdate() {
    try {
      const info = await call('update:check');
      set({ update: info });
      // a new version: fetch it in the background (installing it always needs a click)
      if (info.hasUpdate && info.assetName && !info.downloaded && !info.downloading && get().settings?.autoDownloadUpdates) void get().downloadUpdate();
    } catch {
      set({ update: null });
    }
  },

  async downloadUpdate() {
    try {
      await call('update:download');
      set((s) => (s.update ? { update: { ...s.update, downloading: true } } : s));
    } catch (e) {
      get().toast('error', errMsg(e));
    }
  },

  async installUpdate() {
    try {
      await call('update:install');
      get().toast('info', '…');
    } catch (e) {
      get().toast('error', errMsg(e));
    }
  },

  async refreshMemory() {
    try { set({ sysMemory: await call('system:memory') }); } catch { /* the sliders work without it */ }
  },

  selected() {
    const { instances, selectedId } = get();
    return instances.find((i) => i.id === selectedId) ?? null;
  },
}));

export function activeOp(ops: Record<string, OpProgress>, instanceId?: string): OpProgress | null {
  const list = Object.values(ops).filter((o) => (instanceId ? o.instanceId === instanceId : true));
  return list.find((o) => o.status === 'running') ?? null;
}
