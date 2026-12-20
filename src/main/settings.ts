import * as path from 'node:path';
import type { AppSettings } from '../shared/types';
import { DEFAULT_DNS_SERVERS, DEFAULT_DOH_URL } from '../shared/dns';
import { DEFAULT_THEME } from '../shared/theme';
import { DEFAULT_HOME_BOTTOM_TILES, DEFAULT_HOME_RAIL_TILES, DEFAULT_HOME_SIDE_ORDER } from '../shared/home';
import { appSettingsPatchSchema, appSettingsSchema } from '../shared/schemas';
import { AppError } from './errors';
import { readJson, writeJsonAtomic } from './storage';

export const DEFAULT_SETTINGS: AppSettings = {
  instancesDir: '',
  downloadsDir: '',
  downloadThreads: 16,
  downloadCache: true,
  javaPath: '',
  memoryMinMb: 1024,
  memoryMaxMb: 4096,
  memoryAuto: true,
  jvmArgs: '-XX:+UseG1GC',
  width: 1280,
  height: 720,
  fullscreen: false,
  closeBehavior: 'quit',
  dontShowRepairMenu: false,
  checkUpdates: true,
  autoDownloadUpdates: true,
  autoInstallUpdates: true,
  updateRepo: '',
  uiSounds: true,
  soundVolume: 50,
  discordRpc: true,
  discordShowInstance: true,
  themeBg: DEFAULT_THEME.bg,
  themeAccent: DEFAULT_THEME.accent,
  themeSecondary: DEFAULT_THEME.secondary,
  themeHighlight: DEFAULT_THEME.highlight,
  uiScale: 100,
  cornerStyle: 'normal',
  density: 'normal',
  panelOpacity: 100,
  accentStrength: 100,
  glow: 100,
  fontScale: 100,
  borderWidth: 1,
  elevation: 100,
  hoverEffect: 'glow',
  buttonStyle: 'solid',
  titlebarStyle: 'gradient',
  sidebarStyle: 'gradient',
  navHighlight: 'bar',
  scrollbarStyle: 'thin',
  showTagline: true,
  fontMode: 'pixel',
  animations: true,
  compactSidebar: false,
  sidebarWidth: 232,
  hiddenPages: [],
  sidebarSide: 'left',
  panelSide: 'right',
  panelWidth: 380,
  showStatusBar: true,
  bgImage: '',
  bgOpacity: 100,
  bgDim: 35,
  bgBlur: 0,
  bgPanelBlur: 12,
  bgFit: 'cover',
  bgPosition: 'center',
  bgSaturation: 100,
  bgBrightness: 100,
  bgHue: 0,
  bgMotion: false,
  aiInstructions: '',
  aiPluginWriting: false,
  customCss: '',
  customHtml: '',
  dnsMode: 'system',
  dnsServers: DEFAULT_DNS_SERVERS,
  dnsDohUrl: DEFAULT_DOH_URL,
  msClientId: '',
  accountMode: 'microsoft',
  offlineName: '',
  lastInstanceId: null,
  language: 'ru',
  launcherImportSeen: false,
  friendsServerUrl: 'https://chaldserver.dynmap.xyz',
  developerMode: false,
  homeStyle: 'unified',
  homeSkin: '',
  homeSkinVariant: 'classic',
  homeBgImage: '',
  homeBgDim: 35,
  homeBgBlur: 0,
  homeBgFit: 'cover',
  homeBgPosition: 'center',
  homeBgSaturation: 100,
  homeBgBrightness: 100,
  homeBgHue: 0,
  homeBgMotion: false,
  homeTileSize: 'normal',
  homeGlow: 100,
  homeShowHero: true,
  homeRailTiles: [...DEFAULT_HOME_RAIL_TILES],
  homeBottomTiles: [...DEFAULT_HOME_BOTTOM_TILES],
  homeSideOrder: [...DEFAULT_HOME_SIDE_ORDER],
};

export class SettingsStore {
  private cache: AppSettings | null = null;

  constructor(private file: string) {}

  async get(): Promise<AppSettings> {
    if (this.cache) return this.cache;
    let stored: unknown = null;
    try {
      stored = await readJson<unknown>(this.file);
    } catch {
      stored = null; // corrupted file: fall back to defaults, do not crash
    }
    const merged = { ...DEFAULT_SETTINGS, ...(typeof stored === 'object' && stored ? stored : {}) };
    const parsed = appSettingsSchema.safeParse(merged);
    const data = parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
    data.friendsServerUrl = DEFAULT_SETTINGS.friendsServerUrl; // locked
    this.cache = data;
    return this.cache;
  }

  async set(patch: unknown): Promise<AppSettings> {
    const p = appSettingsPatchSchema.safeParse(patch);
    if (!p.success) throw new AppError('SETTINGS_INVALID', p.error.issues[0]?.message ?? 'Некорректные настройки');
    // Friends server URL is fixed — ignore any attempts to change it
    const { friendsServerUrl: _ignored, ...safePatch } = p.data as Record<string, unknown>;
    const next = { ...(await this.get()), ...safePatch, friendsServerUrl: DEFAULT_SETTINGS.friendsServerUrl };
    const full = appSettingsSchema.safeParse(next);
    if (!full.success) throw new AppError('SETTINGS_INVALID', full.error.issues[0]?.message ?? 'Некорректные настройки');
    for (const key of ['instancesDir', 'downloadsDir'] as const) {
      const v = full.data[key];
      if (v && !path.isAbsolute(v)) throw new AppError('SETTINGS_INVALID', 'Путь к папке должен быть абсолютным');
    }
    if (full.data.javaPath && !path.isAbsolute(full.data.javaPath)) {
      throw new AppError('SETTINGS_INVALID', 'Путь к Java должен быть абсолютным');
    }
    await writeJsonAtomic(this.file, full.data);
    this.cache = full.data;
    return full.data;
  }
}
