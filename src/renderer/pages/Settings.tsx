import { useEffect, useRef, useState, type ReactNode } from 'react';
import { appSettingsSchema } from '../../shared/schemas';
import type { AppSettings, DnsTestResult, JavaInstall } from '../../shared/types';
import { DEFAULT_DNS_SERVERS, DEFAULT_DOH_URL, DNS_PLAIN_PRESETS, DOH_PRESETS, type DnsMode } from '../../shared/dns';
import { call, errMsg } from '../api';
import { AccountSection } from '../components/AccountSection';
import { DiscordSection } from '../components/Discord';
import { LauncherStorage } from '../components/LauncherStorage';
import { NAV_PAGES } from '../components/Shell';
import { Icon } from '../components/Icon';
import { JvmPresets } from '../components/JvmPresets';
import { LauncherIconStrip, LauncherImportDialog } from '../components/LauncherImport';
import { MemorySliders } from '../components/MemorySliders';
import { Field, Switch, Select } from '../components/ui';
import { recommendMemory } from '../../shared/memory';
import { useStore } from '../store';
import { ColorField } from '../components/ColorField';
import { DEFAULT_THEME, effectiveBg, glassLevel, THEME_PRESETS, toHex, type ThemeColors } from '../../shared/theme';
import { LAUNCHER_PRESETS, presetMatches, type LauncherPreset } from '../../shared/presets';
import { accentStrengthFromSettings, applyLook, applyTheme, glassFromSettings, lookFromSettings, panelOpacityFromSettings, themeFromSettings, type LookSettings } from '../theme';
import { applyBackground, applyHomeBackground, bgFromSettings, DEFAULT_PICKED_OPACITY, homeBgFromSettings, pruneBackgrounds, storeBackground, useBackgroundUrl } from '../background';
import { memoryText, numOrNull } from '../util';
import { NewYearSetting } from '../components/NewYear';
import { LOCALES, useI18n, type Locale } from '../i18n';
import {
  installPluginFile,
  listInstalledPlugins,
  reloadPlugins,
  removeInstalledPlugin,
  setPluginEnabled,
  usePlugins,
} from '../plugins';
import type { StudioProject } from '../../shared/studio';
import { isSlimSkin } from '../../shared/skin';
import { SkinPreview } from '../components/SkinPreview';
import { DEFAULT_SKIN_DATA_URL, DEFAULT_SKIN_VARIANT } from '../defaultSkin';
import { useAccountSkin } from '../accountSkin';
import { normalizeHomeSideOrder, normalizeHomeTileLayout, type HomeSideId, type HomeTileId } from '../../shared/home';
import { HomeLayoutEditor } from '../components/HomeLayoutEditor';

type Draft = {
  instancesDir: string; downloadsDir: string; downloadThreads: number; downloadCache: boolean; javaPath: string; memAuto: boolean; min: number; max: number; jvmArgs: string;
  width: string; height: string; fullscreen: boolean; closeBehavior: AppSettings['closeBehavior']; dontShowRepairMenu: boolean;
  checkUpdates: boolean; autoDownload: boolean; autoInstall: boolean; updateRepo: string; uiSounds: boolean; soundVolume: number;
  discordRpc: boolean; discordShowInstance: boolean;
  themeBg: string; themeAccent: string; themeSecondary: string; themeHighlight: string;
  uiScale: number; cornerStyle: LookSettings['cornerStyle']; density: LookSettings['density']; panelOpacity: number; accentStrength: number; glow: number; fontMode: LookSettings['fontMode']; animations: boolean; compactSidebar: boolean; sidebarWidth: number;
  fontScale: number; borderWidth: number; elevation: number; hoverEffect: AppSettings['hoverEffect']; buttonStyle: AppSettings['buttonStyle']; titlebarStyle: AppSettings['titlebarStyle']; sidebarStyle: AppSettings['sidebarStyle']; navHighlight: AppSettings['navHighlight']; scrollbarStyle: AppSettings['scrollbarStyle']; showTagline: boolean;
  hiddenPages: string[]; sidebarSide: AppSettings['sidebarSide']; panelSide: AppSettings['panelSide']; panelWidth: number; showStatusBar: boolean; customCss: string; customHtml: string;
  bgImage: string; bgOpacity: number; bgDim: number; bgBlur: number; bgPanelBlur: number; bgFit: AppSettings['bgFit']; bgPosition: AppSettings['bgPosition']; bgSaturation: number; bgBrightness: number; bgHue: number; bgMotion: boolean;
  dnsMode: DnsMode; dnsServers: string; dnsDohUrl: string;
  language: Locale;
  developerMode: boolean;
  homeStyle: AppSettings['homeStyle'];
  homeSkin: string; homeSkinVariant: AppSettings['homeSkinVariant'];
  homeTileSize: AppSettings['homeTileSize']; homeGlow: number; homeShowHero: boolean;
  homeRailTiles: HomeTileId[]; homeBottomTiles: HomeTileId[]; homeSideOrder: HomeSideId[];
  homeBgImage: string; homeBgDim: number; homeBgBlur: number; homeBgFit: AppSettings['homeBgFit']; homeBgPosition: AppSettings['homeBgPosition'];
  homeBgSaturation: number; homeBgBrightness: number; homeBgHue: number; homeBgMotion: boolean;
  aiInstructions: string; aiPluginWriting: boolean;
};

const toDraft = (s: AppSettings): Draft => {
  const layout = normalizeHomeTileLayout(s.homeRailTiles, s.homeBottomTiles);
  return {
  instancesDir: s.instancesDir, downloadsDir: s.downloadsDir, downloadThreads: s.downloadThreads, downloadCache: s.downloadCache, javaPath: s.javaPath, memAuto: s.memoryAuto, min: s.memoryMinMb, max: s.memoryMaxMb, jvmArgs: s.jvmArgs,
  width: String(s.width), height: String(s.height), fullscreen: s.fullscreen, closeBehavior: s.closeBehavior, dontShowRepairMenu: s.dontShowRepairMenu, checkUpdates: s.checkUpdates, autoDownload: s.autoDownloadUpdates, autoInstall: s.autoInstallUpdates, updateRepo: s.updateRepo, uiSounds: s.uiSounds, soundVolume: s.soundVolume, discordRpc: s.discordRpc, discordShowInstance: s.discordShowInstance, themeBg: s.themeBg, themeAccent: s.themeAccent, themeSecondary: s.themeSecondary, themeHighlight: s.themeHighlight,
  uiScale: s.uiScale, cornerStyle: s.cornerStyle, density: s.density ?? 'normal', panelOpacity: s.panelOpacity ?? 100, accentStrength: s.accentStrength ?? 100, glow: s.glow, fontMode: s.fontMode, animations: s.animations, compactSidebar: s.compactSidebar, sidebarWidth: s.sidebarWidth ?? 232,
  fontScale: s.fontScale ?? 100, borderWidth: s.borderWidth ?? 1, elevation: s.elevation ?? 100,
  hoverEffect: s.hoverEffect ?? 'glow', buttonStyle: s.buttonStyle ?? 'solid', titlebarStyle: s.titlebarStyle ?? 'gradient',
  sidebarStyle: s.sidebarStyle ?? 'gradient', navHighlight: s.navHighlight ?? 'bar', scrollbarStyle: s.scrollbarStyle ?? 'thin', showTagline: s.showTagline ?? true,
  hiddenPages: s.hiddenPages, sidebarSide: s.sidebarSide, panelSide: s.panelSide, panelWidth: s.panelWidth, showStatusBar: s.showStatusBar, customCss: s.customCss, customHtml: s.customHtml,
  bgImage: s.bgImage ?? '', bgOpacity: s.bgOpacity ?? 100, bgDim: s.bgDim ?? 35, bgBlur: s.bgBlur ?? 0, bgPanelBlur: s.bgPanelBlur ?? 12, bgFit: s.bgFit ?? 'cover', bgPosition: s.bgPosition ?? 'center',
  bgSaturation: s.bgSaturation ?? 100, bgBrightness: s.bgBrightness ?? 100, bgHue: s.bgHue ?? 0, bgMotion: s.bgMotion ?? false,
  dnsMode: s.dnsMode ?? 'system', dnsServers: s.dnsServers || DEFAULT_DNS_SERVERS, dnsDohUrl: s.dnsDohUrl || DEFAULT_DOH_URL,
  language: s.language ?? 'ru',
  developerMode: s.developerMode ?? false,
  homeStyle: s.homeStyle ?? 'unified',
  homeSkin: s.homeSkin ?? '', homeSkinVariant: s.homeSkinVariant ?? 'classic',
  homeTileSize: s.homeTileSize ?? 'normal', homeGlow: s.homeGlow ?? 100, homeShowHero: s.homeShowHero ?? true,
  homeRailTiles: layout.rail, homeBottomTiles: layout.bottom, homeSideOrder: normalizeHomeSideOrder(s.homeSideOrder),
  homeBgImage: s.homeBgImage ?? '', homeBgDim: s.homeBgDim ?? 35, homeBgBlur: s.homeBgBlur ?? 0, homeBgFit: s.homeBgFit ?? 'cover', homeBgPosition: s.homeBgPosition ?? 'center',
  homeBgSaturation: s.homeBgSaturation ?? 100, homeBgBrightness: s.homeBgBrightness ?? 100, homeBgHue: s.homeBgHue ?? 0, homeBgMotion: s.homeBgMotion ?? false,
  aiInstructions: s.aiInstructions ?? '', aiPluginWriting: s.aiPluginWriting ?? false,
  };
};

type Tab = 'general' | 'network' | 'account' | 'game' | 'look' | 'layout' | 'ai' | 'discord' | 'plugins' | 'launcher';
const TABS: { id: Tab; icon: string; key: string }[] = [
  { id: 'general', icon: 'gear', key: 'settings.tabGeneral' },
  { id: 'network', icon: 'globe', key: 'settings.tabNetwork' },
  { id: 'account', icon: 'user', key: 'settings.tabAccount' },
  { id: 'game', icon: 'cube', key: 'settings.tabGame' },
  { id: 'look', icon: 'image', key: 'settings.tabLook' },
  { id: 'layout', icon: 'layers', key: 'settings.tabLayout' },
  { id: 'ai', icon: 'terminal', key: 'settings.tabAi' },
  { id: 'plugins', icon: 'puzzle', key: 'settings.tabPlugins' },
  { id: 'discord', icon: 'globe', key: 'settings.tabDiscord' },
  { id: 'launcher', icon: 'cube', key: 'settings.tabLauncher' },
];

function Section({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <section className="pcard pcard--wide settings-card">
      <h3><span className="settings-card__icon"><Icon name={icon} size={16} /></span> {title}</h3>
      <div className="stack">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const settings = useStore((s) => s.settings);
  const info = useStore((s) => s.info);
  const update = useStore((s) => s.update);
  const sys = useStore((s) => s.sysMemory);
  const sel = useStore((s) => s.selected());
  const { saveSettings, toast, checkUpdate } = useStore.getState();
  const accountSkin = useAccountSkin();
  const [d, setD] = useState<Draft | null>(settings ? toDraft(settings) : null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [javas, setJavas] = useState<JavaInstall[] | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [tab, setTab] = useState<Tab>('general');
  const [dnsTest, setDnsTest] = useState<DnsTestResult | null>(null);
  const [dnsTesting, setDnsTesting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pluginProjects, setPluginProjects] = useState<StudioProject[]>([]);
  const [installingPlugin, setInstallingPlugin] = useState(false);
  const pluginInputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const homeBgInputRef = useRef<HTMLInputElement>(null);
  const homeSkinInputRef = useRef<HTMLInputElement>(null);
  const { plugins: loadedPlugins, enabled: enabledPluginIds } = usePlugins();
  const homeBgPreviewUrl = useBackgroundUrl(d?.homeBgImage ?? '');

  useEffect(() => { if (settings && !d) setD(toDraft(settings)); }, [settings, d]);
  useEffect(() => { void useStore.getState().refreshMemory(); }, []);
  // live preview: the draft colors are shown at once; leaving the page returns to the saved ones
  const draftTheme = d ? JSON.stringify([d.themeBg, d.themeAccent, d.themeSecondary, d.themeHighlight, glassLevel(d.homeStyle === 'stage' ? d.bgImage : '', d.bgOpacity), panelOpacityFromSettings(d), accentStrengthFromSettings(d)]) : null;
  useEffect(() => {
    if (!draftTheme) return;
    const [bg, accent, secondary, highlight, glass, panel, strength] = JSON.parse(draftTheme) as [string, string, string, string, number, number, number];
    applyTheme({ bg, accent, secondary, highlight }, glass, panel, strength);
  }, [draftTheme]);
  const draftSettings = d ? ({ ...(settings as AppSettings), ...d } as unknown as AppSettings) : null;
  const draftBg = d ? JSON.stringify(bgFromSettings(draftSettings!)) : null;
  useEffect(() => { if (draftBg) void applyBackground(JSON.parse(draftBg)); }, [draftBg]);
  const draftHomeBg = d ? JSON.stringify(homeBgFromSettings(draftSettings!)) : null;
  useEffect(() => { if (draftHomeBg) applyHomeBackground(JSON.parse(draftHomeBg)); }, [draftHomeBg]);
  const draftLook = d ? JSON.stringify(lookFromSettings(draftSettings!)) : null;
  useEffect(() => { if (draftLook) applyLook(JSON.parse(draftLook) as LookSettings); }, [draftLook]);
  useEffect(() => () => {
    const saved = useStore.getState().settings;
    if (saved) {
      applyTheme(themeFromSettings(saved), glassFromSettings(saved), panelOpacityFromSettings(saved), accentStrengthFromSettings(saved));
      applyLook(lookFromSettings(saved));
      void applyBackground(bgFromSettings(saved));
      applyHomeBackground(homeBgFromSettings(saved));
    }
  }, []);
  useEffect(() => {
    if (tab !== 'plugins') return;
    setPluginProjects(listInstalledPlugins());
    reloadPlugins();
  }, [tab]);
  if (!settings || !d) return null;
  const colors: ThemeColors = { bg: d.themeBg, accent: d.themeAccent, secondary: d.themeSecondary, highlight: d.themeHighlight };
  const setColors = (c: ThemeColors) => setD({ ...d, themeBg: c.bg, themeAccent: c.accent, themeSecondary: c.secondary, themeHighlight: c.highlight });
  const applyPreset = (preset: LauncherPreset) => {
    setD({ ...d, ...(preset.patch as Partial<Draft>) });
    toast('info', t('settings.presetApplied'));
  };
  const bgTooLight = toHex(effectiveBg(colors.bg)) !== colors.bg.toLowerCase();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });
  const applyHomeStyle = async (style: AppSettings['homeStyle']) => {
    const prev = useStore.getState().settings?.homeStyle ?? 'unified';
    set('homeStyle', style);
    try {
      await saveSettings({ homeStyle: style });
    } catch (e) {
      setD((cur) => (cur ? { ...cur, homeStyle: prev } : cur));
      toast('error', errMsg(e));
    }
  };
  const advice = sys ? recommendMemory({ totalMb: sys.totalMb, modCount: sel?.modCount ?? 0, loader: sel?.loader.type ?? 'vanilla' }) : null;
  const homeDollPreview = d.homeSkin
    ? { dataUrl: d.homeSkin, variant: d.homeSkinVariant }
    : accountSkin.skin ?? (accountSkin.loaded ? { dataUrl: DEFAULT_SKIN_DATA_URL, variant: DEFAULT_SKIN_VARIANT } : null);
  const dirty = JSON.stringify(d) !== JSON.stringify(toDraft(settings));

  const pick = async (k: 'instancesDir' | 'downloadsDir', title: string) => {
    try { const p = await call('dialog:pickDirectory', { title }); if (p) set(k, p); } catch (e) { toast('error', errMsg(e)); }
  };
  const detect = async () => {
    setDetecting(true);
    try { setJavas(await call('java:detect')); } catch (e) { toast('error', errMsg(e)); } finally { setDetecting(false); }
  };
  const setDns = (patch: Partial<Pick<Draft, 'dnsMode' | 'dnsServers' | 'dnsDohUrl'>>) => { setD({ ...d, ...patch }); setDnsTest(null); };
  const testDns = async () => {
    setDnsTesting(true);
    setDnsTest(null);
    try { setDnsTest(await call('net:testDns', { dnsMode: d.dnsMode, dnsServers: d.dnsServers.trim(), dnsDohUrl: d.dnsDohUrl.trim() })); } catch (e) { toast('error', errMsg(e)); } finally { setDnsTesting(false); }
  };
  const save = async () => {
    const nums = { width: numOrNull(d.width), height: numOrNull(d.height) };
    for (const [k, v] of Object.entries(nums)) if (v === null || Number.isNaN(v)) return setError(k);
    const next = { ...settings, instancesDir: d.instancesDir.trim(), downloadsDir: d.downloadsDir.trim(), downloadThreads: d.downloadThreads, downloadCache: d.downloadCache, javaPath: d.javaPath.trim(), memoryAuto: d.memAuto, memoryMinMb: d.min, memoryMaxMb: d.max, jvmArgs: d.jvmArgs, fullscreen: d.fullscreen, closeBehavior: d.closeBehavior, dontShowRepairMenu: d.dontShowRepairMenu, checkUpdates: d.checkUpdates, autoDownloadUpdates: d.autoDownload, autoInstallUpdates: d.autoInstall, updateRepo: d.updateRepo.trim(), uiSounds: d.uiSounds, soundVolume: d.soundVolume, discordRpc: d.discordRpc, discordShowInstance: d.discordShowInstance, themeBg: d.themeBg, themeAccent: d.themeAccent, themeSecondary: d.themeSecondary, themeHighlight: d.themeHighlight, uiScale: d.uiScale, cornerStyle: d.cornerStyle, density: d.density, panelOpacity: d.panelOpacity, accentStrength: d.accentStrength, glow: d.glow, fontMode: d.fontMode, animations: d.animations, compactSidebar: d.compactSidebar, sidebarWidth: d.sidebarWidth, fontScale: d.fontScale, borderWidth: d.borderWidth, elevation: d.elevation, hoverEffect: d.hoverEffect, buttonStyle: d.buttonStyle, titlebarStyle: d.titlebarStyle, sidebarStyle: d.sidebarStyle, navHighlight: d.navHighlight, scrollbarStyle: d.scrollbarStyle, showTagline: d.showTagline, hiddenPages: d.hiddenPages, sidebarSide: d.sidebarSide, panelSide: d.panelSide, panelWidth: d.panelWidth, showStatusBar: d.showStatusBar, customCss: d.customCss, customHtml: d.customHtml, bgImage: d.bgImage, bgOpacity: d.bgOpacity, bgDim: d.bgDim, bgBlur: d.bgBlur, bgPanelBlur: d.bgPanelBlur, bgFit: d.bgFit, bgPosition: d.bgPosition, bgSaturation: d.bgSaturation, bgBrightness: d.bgBrightness, bgHue: d.bgHue, bgMotion: d.bgMotion, aiInstructions: d.aiInstructions.trim(), aiPluginWriting: d.aiPluginWriting, language: d.language, developerMode: d.developerMode, homeStyle: d.homeStyle, homeSkin: d.homeSkin, homeSkinVariant: d.homeSkinVariant,
      homeTileSize: d.homeTileSize, homeGlow: d.homeGlow, homeShowHero: d.homeShowHero,
      homeRailTiles: d.homeRailTiles, homeBottomTiles: d.homeBottomTiles, homeSideOrder: d.homeSideOrder,
      homeBgImage: d.homeBgImage, homeBgDim: d.homeBgDim, homeBgBlur: d.homeBgBlur, homeBgFit: d.homeBgFit, homeBgPosition: d.homeBgPosition,
      homeBgSaturation: d.homeBgSaturation, homeBgBrightness: d.homeBgBrightness, homeBgHue: d.homeBgHue, homeBgMotion: d.homeBgMotion,
      dnsMode: d.dnsMode, dnsServers: d.dnsServers.trim(), dnsDohUrl: d.dnsDohUrl.trim(), ...nums };
    const p = appSettingsSchema.safeParse(next);
    if (!p.success) return setError(p.error.issues[0]?.message ?? 'error');
    setSaving(true);
    setError(null);
    try {
      const { accountMode: _a, offlineName: _o, msClientId: _m, lastInstanceId: _l, ...patch } = p.data;
      const saved = await saveSettings(patch);
      setD(toDraft(saved));
      void pruneBackgrounds([saved.bgImage, saved.homeBgImage]);
      toast('ok', t('settings.saved'));
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  const { t } = useI18n();

  const pickHomeSkin = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 64 * 1024) throw new Error('bad');
      const raw = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('read'));
        reader.readAsDataURL(file);
      });
      const comma = raw.indexOf(',');
      if (comma < 0) throw new Error('bad');
      const b64 = raw.slice(comma + 1);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (bytes.length < pngSig.length || pngSig.some((v, i) => bytes[i] !== v)) throw new Error('bad');
      const dataUrl = `data:image/png;base64,${b64}`;
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('bad'));
        img.src = dataUrl;
      });
      if (img.naturalWidth !== 64 || (img.naturalHeight !== 64 && img.naturalHeight !== 32)) throw new Error('bad');
      let variant: AppSettings['homeSkinVariant'] = 'classic';
      if (img.naturalHeight === 64) {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const px = ctx.getImageData(0, 0, 64, 64).data;
          if (isSlimSkin(px, 64, 64)) variant = 'slim';
        }
      }
      setD((cur) => (cur ? { ...cur, homeSkin: dataUrl, homeSkinVariant: variant } : cur));
    } catch {
      toast('error', t('settings.homeDollBad'));
    }
  };

  const pickBackground = async (file: File | undefined) => {
    if (!file) return;
    try {
      const id = await storeBackground(file);
      // When a photo is set, use translucent panels so the background is visible across all tabs.
      setD((cur) => (cur ? {
        ...cur,
        bgImage: id,
        bgOpacity: cur.bgOpacity >= 100 ? DEFAULT_PICKED_OPACITY : cur.bgOpacity,
        bgDim: cur.bgDim < 25 ? 40 : cur.bgDim,
        bgPanelBlur: cur.bgPanelBlur < 8 ? 16 : cur.bgPanelBlur,
        panelOpacity: cur.panelOpacity > 85 ? 72 : cur.panelOpacity,
      } : cur));
    } catch (e) {
      toast('error', t(e instanceof Error && e.message === 'BG_TOO_BIG' ? 'settings.bgTooBig' : 'settings.bgBad'));
    }
  };

  const pickHomeBackground = async (file: File | undefined) => {
    if (!file) return;
    try {
      const id = await storeBackground(file);
      setD((cur) => (cur ? {
        ...cur,
        homeBgImage: id,
        homeBgDim: cur.homeBgDim < 25 ? 40 : cur.homeBgDim,
      } : cur));
    } catch (e) {
      toast('error', t(e instanceof Error && e.message === 'BG_TOO_BIG' ? 'settings.bgTooBig' : 'settings.bgBad'));
    }
  };

  const refreshPluginList = () => setPluginProjects(listInstalledPlugins());
  const installPlugin = async (file: File | undefined) => {
    if (!file) return;
    setInstallingPlugin(true);
    try {
      const result = await installPluginFile(file);
      refreshPluginList();
      toast('ok', t('settings.pluginsInstalled', { name: result.project.name }));
      for (const warning of result.warnings) toast('info', warning);
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setInstallingPlugin(false);
    }
  };
  const removePlugin = (project: StudioProject) => {
    if (!window.confirm(t('settings.pluginsRemoveConfirm', { name: project.name }))) return;
    removeInstalledPlugin(project.id);
    refreshPluginList();
    toast('info', t('settings.pluginsRemoved', { name: project.name }));
  };

  return (
    <div className="page">
      <header className="page-head"><div className="page-head__title"><Icon name="gear" size={40} /><div><h1>{t('settings.title')}</h1><p>{t('settings.account')}, {t('settings.paths')}, Java</p></div></div></header>

      <nav className="tabs settings-tabs" role="tablist" aria-label={t('settings.title')}>
        {TABS.filter((x) => x.id !== 'plugins' || d.developerMode).map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className={`tab${tab === x.id ? ' is-on' : ''}`} onClick={() => setTab(x.id)}>
            <Icon name={x.icon} size={16} /> {t(x.key)}
          </button>
        ))}
      </nav>

      {tab === 'launcher' && <LauncherStorage />}

      {tab === 'general' && <>
      <Section icon="globe" title={t('settings.language')}>
        <Field label={t('settings.language')} hint={t('settings.languageHint')}>
          <Select className="input" value={d.language} onChange={(e) => set('language', e.target.value as Locale)}>
            {LOCALES.map((loc) => (
              <option key={loc.id} value={loc.id}>{loc.native} ({loc.label})</option>
            ))}
          </Select>
        </Field>
      </Section>

      <Section icon="download" title={t('import.title')}>
        <p className="muted">{t('import.hint')}</p>
        <LauncherIconStrip />
        <div><button type="button" className="btn btn--outline" onClick={() => setImportOpen(true)}><Icon name="download" size={16} /> {t('import.open')}</button></div>
      </Section>

      <Section icon="gear" title={t('settings.behavior')}>
        <Field label={t('settings.closeBehavior')}>
          <Select className="input" value={d.closeBehavior} onChange={(e) => set('closeBehavior', e.target.value as Draft['closeBehavior'])}>
            <option value="quit">{t('settings.closeQuit')}</option>
            <option value="minimize-while-playing">{t('settings.closeMinimize')}</option>
          </Select>
        </Field>
      </Section>

      <Section icon="wrench" title={t('settings.developer')}>
        <div className="row row--between"><span>{t('settings.developerMode')}</span><Switch checked={d.developerMode} label={t('settings.developerMode')} onChange={(v) => set('developerMode', v)} /></div>
        <p className="muted">{t('settings.developerModeHint')}</p>
      </Section>

      <Section icon="refresh" title={t('settings.updates')}>
        <div className="row row--between"><span>{t('settings.checkUpdates')}</span><Switch checked={d.checkUpdates} label={t('settings.checkUpdates')} onChange={(v) => set('checkUpdates', v)} /></div>
        <div className="row row--between"><span>{t('settings.autoDownload')}</span><Switch checked={d.autoDownload} label={t('settings.autoDownload')} onChange={(v) => set('autoDownload', v)} /></div>
        <div className="row row--between"><span>{t('settings.autoInstall')}</span><Switch checked={d.autoInstall} label={t('settings.autoInstall')} onChange={(v) => set('autoInstall', v)} /></div>
        <Field label="GitHub">
          <input className="input" value={d.updateRepo} onChange={(e) => set('updateRepo', e.target.value)} placeholder="ChaldS-mods/ChaldLauncher" spellCheck={false} />
        </Field>
        <div className="row">
          <button type="button" className="btn btn--sm" onClick={() => void checkUpdate()}>{t('settings.checkNow')}</button>
          {update && <span className="muted">{!update.configured ? t('update.check') : update.hasUpdate ? `${t('update.available')} ${update.latest}` : t('update.upToDate')}</span>}
        </div>
      </Section>
      </>}

      {tab === 'network' && <>
      <Section icon="globe" title={t('settings.network')}>
        <Field label={t('settings.dns')} hint={t('settings.dnsHint')}>
          <div className="segmented" role="group" aria-label={t('settings.dns')}>
            {(['system', 'plain', 'doh'] as const).map((m) => (
              <button key={m} type="button" className={d.dnsMode === m ? 'is-on' : ''} aria-pressed={d.dnsMode === m} onClick={() => setDns({ dnsMode: m })}>{t(`settings.dns.${m}`)}</button>
            ))}
          </div>
        </Field>
        {d.dnsMode === 'plain' && <>
          <div className="segmented" role="group" aria-label={t('settings.dnsPresets')}>
            {DNS_PLAIN_PRESETS.map((p) => (
              <button key={p.id} type="button" className={d.dnsServers.trim() === p.servers ? 'is-on' : ''} aria-pressed={d.dnsServers.trim() === p.servers} onClick={() => setDns({ dnsServers: p.servers })}>{p.label}</button>
            ))}
          </div>
          <Field label={t('settings.dnsServers')} hint={t('settings.dnsServersHint')}>
            <input className="input mono" value={d.dnsServers} onChange={(e) => setDns({ dnsServers: e.target.value })} placeholder={DEFAULT_DNS_SERVERS} spellCheck={false} maxLength={200} />
          </Field>
        </>}
        {d.dnsMode === 'doh' && <>
          <div className="segmented" role="group" aria-label={t('settings.dnsPresets')}>
            {DOH_PRESETS.map((p) => (
              <button key={p.id} type="button" className={d.dnsDohUrl.trim() === p.url ? 'is-on' : ''} aria-pressed={d.dnsDohUrl.trim() === p.url} onClick={() => setDns({ dnsDohUrl: p.url })}>{p.label}</button>
            ))}
          </div>
          <Field label={t('settings.dohUrl')} hint={t('settings.dohUrlHint')}>
            <input className="input mono" value={d.dnsDohUrl} onChange={(e) => setDns({ dnsDohUrl: e.target.value })} placeholder={DEFAULT_DOH_URL} spellCheck={false} maxLength={256} />
          </Field>
        </>}
        <div className="row">
          <button type="button" className="btn btn--sm" disabled={dnsTesting} onClick={() => void testDns()}>{dnsTesting ? t('settings.dnsTesting') : t('settings.dnsTest')}</button>
          {dnsTest && (dnsTest.ok
            ? <span className="muted" role="status">{t('settings.dnsTestOk', { host: dnsTest.host, ips: dnsTest.addresses.slice(0, 2).join(', '), ms: dnsTest.ms })}</span>
            : <span className="form-error" role="alert">{t('settings.dnsTestFail', { error: dnsTest.error ?? '' })}</span>)}
        </div>
      </Section>

      <Section icon="download" title={t('download.title')}>
        <div className="dl-settings">
          <div className="dl-setting">
            <div className="dl-setting__head">
              <span className="dl-setting__icon"><Icon name="download" size={18} /></span>
              <div className="dl-setting__text">
                <strong>{t('settings.downloadThreads')}</strong>
                <span className="muted">{t('settings.downloadThreadsHint')}</span>
              </div>
            </div>
            <div className="stepper">
              <button type="button" className="stepper__btn" aria-label={`${t('settings.downloadThreads')} −`} disabled={d.downloadThreads <= 1} onClick={() => set('downloadThreads', Math.max(1, d.downloadThreads - 1))}><Icon name="down" size={18} /></button>
              <input className="stepper__value" inputMode="numeric" aria-label={t('settings.downloadThreads')} value={d.downloadThreads} onChange={(e) => {
                const raw = e.target.value.replace(/\D/g, '');
                if (raw) set('downloadThreads', Math.min(32, Math.max(1, Number(raw))));
              }} />
              <button type="button" className="stepper__btn" aria-label={`${t('settings.downloadThreads')} +`} disabled={d.downloadThreads >= 32} onClick={() => set('downloadThreads', Math.min(32, d.downloadThreads + 1))}><Icon name="up" size={18} /></button>
            </div>
          </div>
          <div className="dl-setting">
            <div className="dl-setting__head">
              <span className="dl-setting__icon"><Icon name="layers" size={18} /></span>
              <div className="dl-setting__text">
                <strong>{t('settings.downloadCache')}</strong>
                <span className="muted">{t('settings.downloadCacheHint')}</span>
              </div>
            </div>
            <div className="dl-toggle">
              <span className={d.downloadCache ? 'is-on' : ''}>{d.downloadCache ? t('settings.on') : t('settings.off')}</span>
              <Switch checked={d.downloadCache} label={t('settings.downloadCache')} onChange={(v) => set('downloadCache', v)} />
            </div>
          </div>
        </div>
      </Section>
      </>}

      {tab === 'account' && <>
      <Section icon="user" title={t('settings.account')}><AccountSection /></Section>
      </>}

      {tab === 'game' && <>
      <Section icon="folder" title={t('settings.paths')}>
        <Field label={t('settings.instancesDir')} hint={info ? info.instancesDir : t('settings.defaultPath')}>
          <div className="row"><input className="input" value={d.instancesDir} onChange={(e) => set('instancesDir', e.target.value)} placeholder={t('settings.defaultPath')} /><button type="button" className="btn" onClick={() => void pick('instancesDir', t('settings.instancesDir'))}>{t('action.choose')}</button></div>
        </Field>
        <Field label={t('settings.downloadsDir')} hint={t('settings.defaultPath')}>
          <div className="row"><input className="input" value={d.downloadsDir} onChange={(e) => set('downloadsDir', e.target.value)} placeholder={t('settings.defaultPath')} /><button type="button" className="btn" onClick={() => void pick('downloadsDir', t('settings.downloadsDir'))}>{t('action.choose')}</button></div>
        </Field>
        {info && <p className="faint">{t('settings.dataDir')}<span className="mono">{info.dataDir}</span></p>}
      </Section>

      <Section icon="terminal" title="Java">
        <Field label={t('settings.javaPath')} hint={t('settings.javaAuto')}>
          <div className="row"><input className="input" value={d.javaPath} onChange={(e) => set('javaPath', e.target.value)} placeholder={t('settings.javaAuto')} /><button type="button" className="btn" disabled={detecting} onClick={() => void detect()}>{detecting ? t('common.loading') : 'Java'}</button></div>
        </Field>
        {javas && (javas.length === 0
          ? <p className="muted">Java</p>
          : <ul className="javas">{javas.map((j) => <li key={j.path}><button type="button" className="btn btn--sm" onClick={() => set('javaPath', j.path)}>{t('action.choose')}</button><strong>Java {j.major}</strong><span className="badge badge--plain">{j.source === 'launcher' ? 'launcher' : 'system'}</span><span className="mono muted grow">{j.path}</span></li>)}</ul>)}
      </Section>

      <Section icon="cube" title={t('settings.memory')}>
        <div className="row row--between"><span>{t('settings.memoryAuto')}</span><Switch checked={d.memAuto} label={t('settings.memoryAuto')} onChange={(v) => set('memAuto', v)} /></div>
        {d.memAuto ? (
          <div className="stack">
            <p className="muted">
              {sys ? memoryText(sys.totalMb) : ''}
            </p>
            {advice && <p><strong>{memoryText(advice.minMb)} – {memoryText(advice.maxMb)}</strong></p>}
          </div>
        ) : (
          <MemorySliders minMb={d.min} maxMb={d.max} onChange={(a, b) => setD({ ...d, min: a, max: b })} sys={sys} advice={advice} />
        )}
        <div className="form-grid">
          <Field label={t('settings.width')}><input className="input" inputMode="numeric" value={d.width} onChange={(e) => set('width', e.target.value)} /></Field>
          <Field label={t('settings.height')}><input className="input" inputMode="numeric" value={d.height} onChange={(e) => set('height', e.target.value)} /></Field>
          <div className="form-grid__wide">
            <Field label={t('settings.jvmArgs')} hint={t('settings.jvmPresetsHint')}>
              <JvmPresets value={d.jvmArgs} onChange={(args) => set('jvmArgs', args)} />
              <input className="input" style={{ marginTop: 8 }} value={d.jvmArgs} onChange={(e) => set('jvmArgs', e.target.value)} spellCheck={false} />
            </Field>
          </div>
        </div>
        <div className="row row--between"><span>{t('settings.fullscreen')}</span><Switch checked={d.fullscreen} label={t('settings.fullscreen')} onChange={(v) => set('fullscreen', v)} /></div>
        <div className="row row--between"><span>{t('settings.dontShowRepairMenu')}</span><Switch checked={d.dontShowRepairMenu} label={t('settings.dontShowRepairMenu')} onChange={(v) => set('dontShowRepairMenu', v)} /></div>
      </Section>
      </>}

      {tab === 'look' && <>
      <Section icon="gear" title={t('settings.interface')}>
        <Field label={t('settings.homeDesign')} hint={t('settings.homeDesignHint')}>
          <div className="segmented" role="group" aria-label={t('settings.homeDesign')}>
            {(['unified', 'stage'] as const).map((style) => (
              <button
                key={style}
                type="button"
                className={d.homeStyle === style ? 'is-on' : ''}
                aria-pressed={d.homeStyle === style}
                onClick={() => void applyHomeStyle(style)}
              >
                {t(style === 'unified' ? 'settings.homeDesignNew' : 'settings.homeDesignOld')}
              </button>
            ))}
          </div>
          <span className="field__hint">{t(d.homeStyle === 'unified' ? 'settings.homeDesignNewHint' : 'settings.homeDesignOldHint')}</span>
        </Field>
        {d.homeStyle === 'unified' && <p className="muted">{t('settings.newStyleHint')}</p>}
      </Section>

      {d.homeStyle === 'unified' ? <>
      <Section icon="image" title={t('settings.homeBg')}>
        <p className="muted">{t('settings.homeBgHint')}</p>
        {homeBgPreviewUrl && (
          <div className="home-bg-preview" role="img" aria-label={t('settings.homeBg')}>
            <div className="home__bg" aria-hidden="true">
              <div className="home__bgImg" style={{ backgroundImage: `url("${homeBgPreviewUrl}")` }} />
              <div className="home__bgDim" />
            </div>
          </div>
        )}
        <div className="row row--wrap">
          <input ref={homeBgInputRef} type="file" accept="image/*" hidden onChange={(e) => { void pickHomeBackground(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="btn btn--outline" onClick={() => homeBgInputRef.current?.click()}><Icon name="image" size={16} /> {d.homeBgImage ? t('settings.bgChange') : t('settings.bgPick')}</button>
          <button type="button" className="btn btn--sm" disabled={!d.homeBgImage} onClick={() => set('homeBgImage', '')}>{t('settings.bgRemove')}</button>
        </div>
        {d.homeBgImage && <>
          <Field label={t('settings.bgFit')}>
            <div className="segmented" role="group" aria-label={t('settings.bgFit')}>
              {(['cover', 'contain', 'stretch', 'tile'] as const).map((c) => (
                <button key={c} type="button" className={d.homeBgFit === c ? 'is-on' : ''} aria-pressed={d.homeBgFit === c} onClick={() => set('homeBgFit', c)}>{t(`settings.bgFit.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={t('settings.bgPosition')}>
            <div className="segmented" role="group" aria-label={t('settings.bgPosition')}>
              {(['center', 'top', 'bottom', 'left', 'right'] as const).map((c) => (
                <button key={c} type="button" className={d.homeBgPosition === c ? 'is-on' : ''} aria-pressed={d.homeBgPosition === c} onClick={() => set('homeBgPosition', c)}>{t(`settings.bgPosition.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={`${t('settings.bgDim')}: ${d.homeBgDim}%`}>
            <input type="range" min={0} max={80} step={5} value={d.homeBgDim} onChange={(e) => set('homeBgDim', Number(e.target.value))} aria-label={t('settings.bgDim')} />
          </Field>
          <Field label={`${t('settings.bgBlur')}: ${d.homeBgBlur}px`}>
            <input type="range" min={0} max={40} step={1} value={d.homeBgBlur} onChange={(e) => set('homeBgBlur', Number(e.target.value))} aria-label={t('settings.bgBlur')} />
          </Field>
          <Field label={`${t('settings.bgSaturation')}: ${d.homeBgSaturation}%`}>
            <input type="range" min={0} max={200} step={5} value={d.homeBgSaturation} onChange={(e) => set('homeBgSaturation', Number(e.target.value))} aria-label={t('settings.bgSaturation')} />
          </Field>
          <Field label={`${t('settings.bgBrightness')}: ${d.homeBgBrightness}%`}>
            <input type="range" min={50} max={150} step={5} value={d.homeBgBrightness} onChange={(e) => set('homeBgBrightness', Number(e.target.value))} aria-label={t('settings.bgBrightness')} />
          </Field>
          <Field label={`${t('settings.bgHue')}: ${d.homeBgHue}°`}>
            <input type="range" min={0} max={360} step={5} value={d.homeBgHue} onChange={(e) => set('homeBgHue', Number(e.target.value))} aria-label={t('settings.bgHue')} />
          </Field>
          <div className="row row--between"><span>{t('settings.bgMotion')}</span><Switch checked={d.homeBgMotion} label={t('settings.bgMotion')} onChange={(v) => set('homeBgMotion', v)} /></div>
        </>}
      </Section>

      <Section icon="layers" title={t('settings.homeStyle')}>
        <Field label={t('settings.homeTileSize')}>
          <div className="segmented" role="group" aria-label={t('settings.homeTileSize')}>
            {(['compact', 'normal', 'large'] as const).map((s) => (
              <button key={s} type="button" className={d.homeTileSize === s ? 'is-on' : ''} aria-pressed={d.homeTileSize === s} onClick={() => set('homeTileSize', s)}>{t(`settings.homeTileSize.${s}`)}</button>
            ))}
          </div>
        </Field>
        <Field label={`${t('settings.homeGlow')}: ${d.homeGlow}%`} hint={t('settings.homeGlowHint')}>
          <input type="range" min={0} max={100} step={5} value={d.homeGlow} onChange={(e) => set('homeGlow', Number(e.target.value))} aria-label={t('settings.homeGlow')} />
        </Field>
        <div className="row row--between"><span>{t('settings.homeShowHero')}</span><Switch checked={d.homeShowHero} label={t('settings.homeShowHero')} onChange={(v) => set('homeShowHero', v)} /></div>
        <NewYearSetting />
      </Section>

      <Section icon="shirt" title={t('settings.homeDoll')}>
        <p className="muted">{t('settings.homeDollHint')}</p>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          {homeDollPreview ? (
            <SkinPreview
              dataUrl={homeDollPreview.dataUrl}
              variant={homeDollPreview.variant}
              scale={4}
              label={t('settings.homeDoll')}
            />
          ) : (
            <div className="muted" style={{ width: 64, height: 128, display: 'grid', placeItems: 'center' }} aria-hidden="true">…</div>
          )}
          <div className="row row--wrap">
            <input ref={homeSkinInputRef} type="file" accept="image/png" hidden onChange={(e) => { void pickHomeSkin(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" className="btn btn--outline" onClick={() => homeSkinInputRef.current?.click()}>
              <Icon name="image" size={16} /> {d.homeSkin ? t('settings.homeDollChange') : t('settings.homeDollPick')}
            </button>
            <button type="button" className="btn btn--sm" disabled={!d.homeSkin} onClick={() => setD({ ...d, homeSkin: '', homeSkinVariant: 'classic' })}>
              {t('settings.homeDollReset')}
            </button>
          </div>
        </div>
      </Section>

      <Section icon="gear" title={t('settings.appearance')}>
        <p className="muted">{t('settings.themeHint')}</p>
        <div className="presets" role="group" aria-label={t('settings.themePresets')}>
          {THEME_PRESETS.map((p) => {
            const on = (Object.keys(p.colors) as (keyof ThemeColors)[]).every((k) => p.colors[k] === colors[k].toLowerCase());
            return (
              <button key={p.id} type="button" className={`preset${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => setColors(p.colors)}>
                <span className="preset__sw" style={{ background: p.colors.bg }}><i style={{ background: p.colors.accent }} /><i style={{ background: p.colors.secondary }} /><i style={{ background: p.colors.highlight }} /></span>
                {p.label}
              </button>
            );
          })}
        </div>
        <ColorField label={t('settings.themeBg')} hint={t('settings.themeBgHint')} value={d.themeBg} onChange={(v) => set('themeBg', v)} />
        <ColorField label={t('settings.themeAccent')} hint={t('settings.themeAccentHint')} value={d.themeAccent} onChange={(v) => set('themeAccent', v)} />
        <ColorField label={t('settings.themeSecondary')} value={d.themeSecondary} onChange={(v) => set('themeSecondary', v)} />
        <ColorField label={t('settings.themeHighlight')} value={d.themeHighlight} onChange={(v) => set('themeHighlight', v)} />
        {bgTooLight && <p className="faint">{t('settings.themeLightWarn')}</p>}
        <div className="row"><button type="button" className="btn btn--sm" disabled={JSON.stringify(colors) === JSON.stringify(DEFAULT_THEME)} onClick={() => setColors(DEFAULT_THEME)}>{t('settings.themeReset')}</button></div>
      </Section>
      </> : <>
      <Section icon="image" title={t('settings.presets')}>
        <p className="muted">{t('settings.presetsHint')}</p>
        <div className="presets" role="group" aria-label={t('settings.presets')}>
          {LAUNCHER_PRESETS.map((preset) => {
            const on = presetMatches(preset, d);
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset${on ? ' is-on' : ''}`}
                aria-pressed={on}
                onClick={() => applyPreset(preset)}
                title={t('settings.presetApplied')}
              >
                <span className="preset__sw" style={{ background: preset.patch.themeBg }}>
                  <i style={{ background: preset.patch.themeAccent }} />
                  <i style={{ background: preset.patch.themeSecondary }} />
                  <i style={{ background: preset.patch.themeHighlight }} />
                </span>
                {t(preset.labelKey)}
              </button>
            );
          })}
        </div>
      </Section>

      <Section icon="gear" title={t('settings.interface')}>
        <Field label={`${t('settings.uiScale')}: ${d.uiScale}%`} hint={t('settings.uiScaleHint')}>
          <input type="range" min={80} max={130} step={5} value={d.uiScale} onChange={(e) => set('uiScale', Number(e.target.value))} aria-label={t('settings.uiScale')} />
        </Field>
        <Field label={t('settings.corners')}>
          <div className="segmented" role="group" aria-label={t('settings.corners')}>
            {(['sharp', 'normal', 'round'] as const).map((c) => (
              <button key={c} type="button" className={d.cornerStyle === c ? 'is-on' : ''} aria-pressed={d.cornerStyle === c} onClick={() => set('cornerStyle', c)}>{t(`settings.corners.${c}`)}</button>
            ))}
          </div>
        </Field>
        <Field label={t('settings.density')}>
          <div className="segmented" role="group" aria-label={t('settings.density')}>
            {(['compact', 'normal', 'roomy'] as const).map((c) => (
              <button key={c} type="button" className={d.density === c ? 'is-on' : ''} aria-pressed={d.density === c} onClick={() => set('density', c)}>{t(`settings.density.${c}`)}</button>
            ))}
          </div>
        </Field>
        <Field label={`${t('settings.panelOpacity')}: ${d.panelOpacity}%`} hint={t('settings.panelOpacityHint')}>
          <input type="range" min={40} max={100} step={5} value={d.panelOpacity} onChange={(e) => set('panelOpacity', Number(e.target.value))} aria-label={t('settings.panelOpacity')} />
        </Field>
        <Field label={`${t('settings.accentStrength')}: ${d.accentStrength}%`} hint={t('settings.accentStrengthHint')}>
          <input type="range" min={30} max={100} step={5} value={d.accentStrength} onChange={(e) => set('accentStrength', Number(e.target.value))} aria-label={t('settings.accentStrength')} />
        </Field>
        <Field label={t('settings.fontMode')} hint={t('settings.fontModeHint')}>
          <div className="segmented" role="group" aria-label={t('settings.fontMode')}>
            {(['pixel', 'clean'] as const).map((c) => (
              <button key={c} type="button" className={d.fontMode === c ? 'is-on' : ''} aria-pressed={d.fontMode === c} onClick={() => set('fontMode', c)}>{t(`settings.font.${c}`)}</button>
            ))}
          </div>
        </Field>
        <Field label={`${t('settings.glow')}: ${d.glow}%`}>
          <input type="range" min={0} max={100} step={5} value={d.glow} onChange={(e) => set('glow', Number(e.target.value))} aria-label={t('settings.glow')} />
        </Field>
        <div className="row row--between"><span>{t('settings.animations')}</span><Switch checked={d.animations} label={t('settings.animations')} onChange={(v) => set('animations', v)} /></div>
        <NewYearSetting />
        <div className="row row--between"><span>{t('settings.compactSidebar')}</span><Switch checked={d.compactSidebar} label={t('settings.compactSidebar')} onChange={(v) => set('compactSidebar', v)} /></div>
        {!d.compactSidebar && <Field label={`${t('settings.sidebarWidth')}: ${d.sidebarWidth}px`}>
          <input type="range" min={180} max={320} step={4} value={d.sidebarWidth} onChange={(e) => set('sidebarWidth', Number(e.target.value))} aria-label={t('settings.sidebarWidth')} />
        </Field>}
      </Section>

      <Section icon="layers" title={t('settings.details')}>
        <p className="muted">{t('settings.detailsHint')}</p>
        <Field label={`${t('settings.fontScale')}: ${d.fontScale}%`}>
          <input type="range" min={85} max={125} step={5} value={d.fontScale} onChange={(e) => set('fontScale', Number(e.target.value))} aria-label={t('settings.fontScale')} />
        </Field>
        <Field label={`${t('settings.borderWidth')}: ${d.borderWidth}px`}>
          <input type="range" min={0} max={3} step={1} value={d.borderWidth} onChange={(e) => set('borderWidth', Number(e.target.value))} aria-label={t('settings.borderWidth')} />
        </Field>
        <Field label={`${t('settings.elevation')}: ${d.elevation}%`}>
          <input type="range" min={0} max={100} step={5} value={d.elevation} onChange={(e) => set('elevation', Number(e.target.value))} aria-label={t('settings.elevation')} />
        </Field>
        <Field label={t('settings.hoverEffect')}>
          <Select className="input" value={d.hoverEffect} onChange={(e) => set('hoverEffect', e.target.value as Draft['hoverEffect'])}>
            {(['glow', 'lift', 'none'] as const).map((v) => <option key={v} value={v}>{t(`settings.hoverEffect.${v}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('settings.buttonStyle')}>
          <Select className="input" value={d.buttonStyle} onChange={(e) => set('buttonStyle', e.target.value as Draft['buttonStyle'])}>
            {(['solid', 'outline', 'soft'] as const).map((v) => <option key={v} value={v}>{t(`settings.buttonStyle.${v}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('settings.titlebarStyle')}>
          <Select className="input" value={d.titlebarStyle} onChange={(e) => set('titlebarStyle', e.target.value as Draft['titlebarStyle'])}>
            {(['gradient', 'solid', 'glass'] as const).map((v) => <option key={v} value={v}>{t(`settings.titlebarStyle.${v}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('settings.sidebarStyle')}>
          <Select className="input" value={d.sidebarStyle} onChange={(e) => set('sidebarStyle', e.target.value as Draft['sidebarStyle'])}>
            {(['gradient', 'solid', 'transparent'] as const).map((v) => <option key={v} value={v}>{t(`settings.sidebarStyle.${v}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('settings.navHighlight')}>
          <Select className="input" value={d.navHighlight} onChange={(e) => set('navHighlight', e.target.value as Draft['navHighlight'])}>
            {(['bar', 'pill', 'underline'] as const).map((v) => <option key={v} value={v}>{t(`settings.navHighlight.${v}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('settings.scrollbarStyle')}>
          <Select className="input" value={d.scrollbarStyle} onChange={(e) => set('scrollbarStyle', e.target.value as Draft['scrollbarStyle'])}>
            {(['thin', 'normal', 'hidden'] as const).map((v) => <option key={v} value={v}>{t(`settings.scrollbarStyle.${v}`)}</option>)}
          </Select>
        </Field>
        <div className="row row--between"><span>{t('settings.showTagline')}</span><Switch checked={d.showTagline} label={t('settings.showTagline')} onChange={(v) => set('showTagline', v)} /></div>
      </Section>

      <Section icon="image" title={t('settings.bg')}>
        <p className="muted">{t('settings.bgHint')}</p>
        <div className="row row--wrap">
          <input ref={bgInputRef} type="file" accept="image/*" hidden onChange={(e) => { void pickBackground(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="btn btn--outline" onClick={() => bgInputRef.current?.click()}><Icon name="image" size={16} /> {d.bgImage ? t('settings.bgChange') : t('settings.bgPick')}</button>
          <button type="button" className="btn btn--sm" disabled={!d.bgImage} onClick={() => set('bgImage', '')}>{t('settings.bgRemove')}</button>
        </div>
        {d.bgImage && <>
          <Field label={t('settings.bgFit')}>
            <div className="segmented" role="group" aria-label={t('settings.bgFit')}>
              {(['cover', 'contain', 'stretch', 'tile'] as const).map((c) => (
                <button key={c} type="button" className={d.bgFit === c ? 'is-on' : ''} aria-pressed={d.bgFit === c} onClick={() => set('bgFit', c)}>{t(`settings.bgFit.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={t('settings.bgPosition')}>
            <div className="segmented" role="group" aria-label={t('settings.bgPosition')}>
              {(['center', 'top', 'bottom', 'left', 'right'] as const).map((c) => (
                <button key={c} type="button" className={d.bgPosition === c ? 'is-on' : ''} aria-pressed={d.bgPosition === c} onClick={() => set('bgPosition', c)}>{t(`settings.bgPosition.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={`${t('settings.bgOpacity')}: ${d.bgOpacity}%`} hint={t('settings.bgOpacityHint')}>
            <input type="range" min={10} max={100} step={5} value={d.bgOpacity} onChange={(e) => set('bgOpacity', Number(e.target.value))} aria-label={t('settings.bgOpacity')} />
          </Field>
          <Field label={`${t('settings.bgPanelBlur')}: ${d.bgPanelBlur}px`}>
            <input type="range" min={0} max={30} step={1} value={d.bgPanelBlur} onChange={(e) => set('bgPanelBlur', Number(e.target.value))} aria-label={t('settings.bgPanelBlur')} />
          </Field>
          <Field label={`${t('settings.bgDim')}: ${d.bgDim}%`}>
            <input type="range" min={0} max={80} step={5} value={d.bgDim} onChange={(e) => set('bgDim', Number(e.target.value))} aria-label={t('settings.bgDim')} />
          </Field>
          <Field label={`${t('settings.bgBlur')}: ${d.bgBlur}px`}>
            <input type="range" min={0} max={40} step={1} value={d.bgBlur} onChange={(e) => set('bgBlur', Number(e.target.value))} aria-label={t('settings.bgBlur')} />
          </Field>
          <Field label={`${t('settings.bgSaturation')}: ${d.bgSaturation}%`}>
            <input type="range" min={0} max={200} step={5} value={d.bgSaturation} onChange={(e) => set('bgSaturation', Number(e.target.value))} aria-label={t('settings.bgSaturation')} />
          </Field>
          <Field label={`${t('settings.bgBrightness')}: ${d.bgBrightness}%`}>
            <input type="range" min={50} max={150} step={5} value={d.bgBrightness} onChange={(e) => set('bgBrightness', Number(e.target.value))} aria-label={t('settings.bgBrightness')} />
          </Field>
          <Field label={`${t('settings.bgHue')}: ${d.bgHue}°`}>
            <input type="range" min={0} max={360} step={5} value={d.bgHue} onChange={(e) => set('bgHue', Number(e.target.value))} aria-label={t('settings.bgHue')} />
          </Field>
          <div className="row row--between"><span>{t('settings.bgMotion')}</span><Switch checked={d.bgMotion} label={t('settings.bgMotion')} onChange={(v) => set('bgMotion', v)} /></div>
        </>}
      </Section>

      <Section icon="gear" title={t('settings.appearance')}>
        <p className="muted">{t('settings.themeHint')}</p>
        <div className="presets" role="group" aria-label={t('settings.themePresets')}>
          {THEME_PRESETS.map((p) => {
            const on = (Object.keys(p.colors) as (keyof ThemeColors)[]).every((k) => p.colors[k] === colors[k].toLowerCase());
            return (
              <button key={p.id} type="button" className={`preset${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => setColors(p.colors)}>
                <span className="preset__sw" style={{ background: p.colors.bg }}><i style={{ background: p.colors.accent }} /><i style={{ background: p.colors.secondary }} /><i style={{ background: p.colors.highlight }} /></span>
                {p.label}
              </button>
            );
          })}
        </div>
        <ColorField label={t('settings.themeBg')} hint={t('settings.themeBgHint')} value={d.themeBg} onChange={(v) => set('themeBg', v)} />
        <ColorField label={t('settings.themeAccent')} hint={t('settings.themeAccentHint')} value={d.themeAccent} onChange={(v) => set('themeAccent', v)} />
        <ColorField label={t('settings.themeSecondary')} value={d.themeSecondary} onChange={(v) => set('themeSecondary', v)} />
        <ColorField label={t('settings.themeHighlight')} value={d.themeHighlight} onChange={(v) => set('themeHighlight', v)} />
        {bgTooLight && <p className="faint">{t('settings.themeLightWarn')}</p>}
        <div className="row"><button type="button" className="btn btn--sm" disabled={JSON.stringify(colors) === JSON.stringify(DEFAULT_THEME)} onClick={() => setColors(DEFAULT_THEME)}>{t('settings.themeReset')}</button></div>
      </Section>
      </>}

      <Section icon="play" title={t('settings.sounds')}>
        <div className="row row--between"><span>{t('settings.uiSounds')}</span><Switch checked={d.uiSounds} label={t('settings.uiSounds')} onChange={(v) => set('uiSounds', v)} /></div>
        <Field label={`${t('settings.volume')}: ${d.soundVolume}%`}>
          <input type="range" min={0} max={100} step={5} value={d.soundVolume} disabled={!d.uiSounds} onChange={(e) => set('soundVolume', Number(e.target.value))} aria-label={t('settings.volume')} />
        </Field>
      </Section>
      </>}

      {tab === 'layout' && <>
      <Section icon="layers" title={t('settings.layoutTabs')}>
        <p className="muted">{t('settings.layoutTabsHint')}</p>
        {NAV_PAGES.filter((n) => n.page !== 'settings' && n.page !== 'studio' && n.page !== 'plugins').map((n) => (
          <div key={n.page} className="row row--between">
            <span><Icon name={n.icon} size={16} /> {t(n.labelKey)}</span>
            <Switch checked={!d.hiddenPages.includes(n.page)} label={t(n.labelKey)} onChange={(v) => set('hiddenPages', v ? d.hiddenPages.filter((x) => x !== n.page) : [...d.hiddenPages, n.page])} />
          </div>
        ))}
      </Section>

      {d.homeStyle === 'unified' ? (
        <Section icon="grid" title={t('settings.homeLayout')}>
          <p className="muted">{t('settings.newStyleHint')}</p>
          <HomeLayoutEditor
            value={{ rail: d.homeRailTiles, bottom: d.homeBottomTiles, sideOrder: d.homeSideOrder }}
            onChange={(v) => setD({ ...d, homeRailTiles: v.rail, homeBottomTiles: v.bottom, homeSideOrder: v.sideOrder })}
          />
        </Section>
      ) : <>
        <Section icon="cube" title={t('settings.layoutPlace')}>
          <Field label={t('settings.sidebarSide')}>
            <div className="segmented" role="group" aria-label={t('settings.sidebarSide')}>
              {(['left', 'right'] as const).map((c) => (
                <button key={c} type="button" className={d.sidebarSide === c ? 'is-on' : ''} aria-pressed={d.sidebarSide === c} onClick={() => set('sidebarSide', c)}>{t(`settings.side.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={t('settings.panelSide')} hint={t('settings.panelSideHint')}>
            <div className="segmented" role="group" aria-label={t('settings.panelSide')}>
              {(['right', 'left', 'bottom', 'hidden'] as const).map((c) => (
                <button key={c} type="button" className={d.panelSide === c ? 'is-on' : ''} aria-pressed={d.panelSide === c} onClick={() => set('panelSide', c)}>{t(`settings.side.${c}`)}</button>
              ))}
            </div>
          </Field>
          <Field label={`${t('settings.panelWidth')}: ${d.panelWidth}px`}>
            <input type="range" min={260} max={560} step={10} value={d.panelWidth} disabled={d.panelSide === 'bottom' || d.panelSide === 'hidden'} onChange={(e) => set('panelWidth', Number(e.target.value))} aria-label={t('settings.panelWidth')} />
          </Field>
          <div className="row row--between"><span>{t('settings.showStatusBar')}</span><Switch checked={d.showStatusBar} label={t('settings.showStatusBar')} onChange={(v) => set('showStatusBar', v)} /></div>
        </Section>

        <Section icon="terminal" title={t('settings.customCss')}>
          <p className="muted">{t('settings.customCssHint')}</p>
          <textarea className="input code-area" value={d.customCss} spellCheck={false} maxLength={20000} placeholder={'.sidebar { background: #000; }'} onChange={(e) => set('customCss', e.target.value)} aria-label={t('settings.customCss')} />
          <div className="row"><button type="button" className="btn btn--sm" disabled={!d.customCss} onClick={() => set('customCss', '')}>{t('settings.clear')}</button></div>
        </Section>
      </>}

      <Section icon="home" title={t('settings.customHtml')}>
        <p className="muted">{t('settings.customHtmlHint')}</p>
        <textarea className="input code-area" value={d.customHtml} spellCheck={false} maxLength={20000} placeholder={'<h2>Привет!</h2>'} onChange={(e) => set('customHtml', e.target.value)} aria-label={t('settings.customHtml')} />
        <div className="row"><button type="button" className="btn btn--sm" disabled={!d.customHtml} onClick={() => set('customHtml', '')}>{t('settings.clear')}</button></div>
      </Section>
      </>}

      {tab === 'plugins' && <>
      <Section icon="puzzle" title={t('settings.pluginsTitle')}>
        <p className="muted">{t('settings.pluginsHint')}</p>
        <div className="row">
          <input
            ref={pluginInputRef}
            type="file"
            accept=".js,.studio.json,.zip,application/javascript,application/json,application/zip"
            className="plugin-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void installPlugin(file);
            }}
          />
          <button type="button" className="btn btn--primary" disabled={installingPlugin} onClick={() => pluginInputRef.current?.click()}>
            <Icon name="download" size={15} /> {installingPlugin ? t('common.loading') : t('settings.pluginsInstall')}
          </button>
          <button type="button" className="btn" onClick={() => { reloadPlugins(); refreshPluginList(); }}>
            <Icon name="refresh" size={15} /> {t('plugins.reload')}
          </button>
          <button type="button" className="btn" onClick={() => useStore.getState().go('plugins')}>
            <Icon name="puzzle" size={15} /> {t('nav.plugins')}
          </button>
        </div>
        <p className="faint">{t('settings.pluginsFormats')}</p>
      </Section>

      <Section icon="layers" title={t('plugins.installed')}>
        {pluginProjects.length === 0 ? (
          <p className="muted">{t('plugins.emptyHint')}</p>
        ) : (
          <div className="plugin-settings-list">
            {pluginProjects.map((project) => {
              const loaded = loadedPlugins.find((p) => p.projectId === project.id);
              const on = d.developerMode && enabledPluginIds.includes(project.id);
              return (
                <div className="plugin-settings-row" key={project.id}>
                  <div className="plugin-settings-row__icon"><Icon name="puzzle" size={18} /></div>
                  <div className="plugin-settings-row__body">
                    <strong>{loaded?.name ?? project.name}</strong>
                    <span className="muted">v{loaded?.version ?? '0.1.0'} · {project.id}</span>
                    {loaded?.error && <span className="plugin-card__error">{loaded.error}</span>}
                  </div>
                  <Switch checked={on} label={t(on ? 'plugins.disable' : 'plugins.enable')} onChange={(v) => setPluginEnabled(project.id, v)} />
                  <button type="button" className="btn btn--sm btn--danger" onClick={() => removePlugin(project)}>
                    <Icon name="trash" size={14} /> {t('action.delete')}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Section>
      </>}

      {tab === 'ai' && <>
      <Section icon="terminal" title={t('settings.aiTitle')}>
        <p className="muted">{t('settings.aiInstructionsBody')}</p>
        <Field label={t('settings.aiInstructions')} hint={t('settings.aiInstructionsHint')}>
          <textarea
            className="input code-area"
            value={d.aiInstructions}
            maxLength={4000}
            spellCheck={false}
            placeholder={t('ai.instructionsPlaceholder')}
            onChange={(e) => set('aiInstructions', e.target.value)}
            aria-label={t('settings.aiInstructions')}
          />
          <span className="faint">{d.aiInstructions.length}/4000</span>
        </Field>
      </Section>

      <Section icon="puzzle" title={t('settings.aiPluginsTitle')}>
        <div className="row row--between"><span>{t('settings.aiPluginWriting')}</span><Switch checked={d.aiPluginWriting} label={t('settings.aiPluginWriting')} onChange={(v) => set('aiPluginWriting', v)} /></div>
        <p className="muted">{t('settings.aiPluginWritingHint')}</p>
      </Section>
      </>}

      {tab === 'discord' && <>
      <Section icon="globe" title={t('settings.discord')}>
        <div className="row row--between"><span>{t('settings.discordRpc')}</span><Switch checked={d.discordRpc} label={t('settings.discordRpc')} onChange={(v) => set('discordRpc', v)} /></div>
        <div className="row row--between"><span>{t('settings.discordInstance')}</span><Switch checked={d.discordShowInstance} label={t('settings.discordInstance')} onChange={(v) => set('discordShowInstance', v)} /></div>
        <p className="muted">{t('settings.discordHint')}</p>
      </Section>

      <DiscordSection />
      </>}


      <div className="savebar" role="region" aria-label={t('settings.save')}>
        {error ? <p className="form-error" role="alert">{error}</p> : <span className="muted">{dirty ? '…' : t('settings.saved')}</span>}
        <button className="btn" disabled={!dirty || saving} onClick={() => { setD(toDraft(settings)); setError(null); }}>{t('action.reset')}</button>
        <button className="btn btn--primary" disabled={!dirty || saving} onClick={() => void save()}>{t('action.save')}</button>
      </div>
      {importOpen && <LauncherImportDialog onClose={() => setImportOpen(false)} />}
    </div>
  );
}
