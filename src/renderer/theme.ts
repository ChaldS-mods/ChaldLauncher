import { DEFAULT_THEME, deriveTheme, glassLevel, glassVars, isDefaultTheme, THEME_KEYS, type ThemeColors } from '../shared/theme';
import { readBgCache } from './background';
import type { AppSettings } from '../shared/types';
import { isNewDesign } from './homeLayout';

const CACHE_KEY = 'chald-theme';
let applied: string[] = [];

export const themeFromSettings = (s: Pick<AppSettings, 'themeBg' | 'themeAccent' | 'themeSecondary' | 'themeHighlight'>): ThemeColors => ({
  bg: s.themeBg, accent: s.themeAccent, secondary: s.themeSecondary, highlight: s.themeHighlight,
});

/** Interface opacity for the saved settings: below 1 only while the old design has a background picture. */
export const glassFromSettings = (s: Pick<AppSettings, 'bgImage' | 'bgOpacity' | 'homeStyle'>): number =>
  s.homeStyle === 'stage' ? glassLevel(s.bgImage, s.bgOpacity) : 1;

/**
 * Panel transparency and accent strength are sliders of the old design only.
 * The new design always uses the neutral value, whatever the old design had saved.
 */
export const panelOpacityFromSettings = (s: Pick<AppSettings, 'panelOpacity' | 'homeStyle'>): number =>
  isNewDesign(s.homeStyle) ? 100 : (s.panelOpacity ?? 100);
export const accentStrengthFromSettings = (s: Pick<AppSettings, 'accentStrength' | 'homeStyle'>): number =>
  isNewDesign(s.homeStyle) ? 100 : (s.accentStrength ?? 100);

/** Sets (or, for default colors on fully opaque panels, removes) the CSS variables on <html>. */
export function applyTheme(colors: ThemeColors, glass = 1, panelOpacity = 100, accentStrength = 100): void {
  const root = document.documentElement.style;
  for (const name of applied) root.removeProperty(name);
  applied = [];
  const alpha = Math.max(0.4, Math.min(1, panelOpacity / 100)) * Math.max(0, Math.min(1, glass));
  if (isDefaultTheme(colors) && alpha >= 1 && accentStrength >= 100) return;
  const vars = deriveTheme(colors, accentStrength);
  if (alpha < 1) Object.assign(vars, glassVars(vars, alpha));
  for (const [name, value] of Object.entries(vars)) {
    root.setProperty(name, value);
    applied.push(name);
  }
}

interface CachedTheme {
  colors: ThemeColors;
  panelOpacity: number;
  accentStrength: number;
}

function readCachedTheme(): CachedTheme | null {
  const raw = localStorage.getItem(CACHE_KEY);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Partial<ThemeColors> & {
    colors?: Partial<ThemeColors>;
    panelOpacity?: number;
    accentStrength?: number;
  };
  const valid = (c: Partial<ThemeColors> | undefined): c is ThemeColors =>
    !!c && THEME_KEYS.every((k) => typeof c[k] === 'string');
  if (valid(parsed.colors)) {
    return { colors: parsed.colors, panelOpacity: parsed.panelOpacity ?? 100, accentStrength: parsed.accentStrength ?? 100 };
  }
  // Older versions cached the colors object directly.
  if (valid(parsed)) return { colors: parsed, panelOpacity: 100, accentStrength: 100 };
  return null;
}

/** The last saved colors, so the first frame is already in the user's theme (settings arrive from the main process later). */
export function applyCachedTheme(): void {
  try {
    const bg = readBgCache();
    const glass = bg ? glassLevel(bg.bgImage, bg.bgOpacity) : 1;
    const cached = readCachedTheme();
    if (!cached) { if (glass < 1) applyTheme(DEFAULT_THEME, glass); return; }
    applyTheme(cached.colors, glass, cached.panelOpacity, cached.accentStrength);
  } catch { /* cache is optional */ }
}

export function cacheTheme(colors: ThemeColors, panelOpacity = 100, accentStrength = 100): void {
  try {
    if (isDefaultTheme(colors) && panelOpacity >= 100 && accentStrength >= 100) localStorage.removeItem(CACHE_KEY);
    else localStorage.setItem(CACHE_KEY, JSON.stringify({ colors, panelOpacity, accentStrength }));
  } catch { /* cache is optional */ }
}

export { DEFAULT_THEME };

export type LookSettings = Pick<AppSettings,
  | 'uiScale' | 'cornerStyle' | 'density' | 'glow' | 'fontScale' | 'borderWidth' | 'elevation'
  | 'hoverEffect' | 'buttonStyle' | 'titlebarStyle' | 'sidebarStyle' | 'navHighlight'
  | 'scrollbarStyle' | 'showTagline' | 'fontMode' | 'animations' | 'compactSidebar'
  | 'sidebarWidth' | 'sidebarSide' | 'panelSide' | 'panelWidth' | 'showStatusBar' | 'customCss'>;

const RADII: Record<LookSettings['cornerStyle'], [number, number, number]> = { sharp: [0, 0, 0], normal: [6, 10, 14], round: [10, 16, 24] };
const DENSITY: Record<LookSettings['density'], number> = { compact: 0.88, normal: 1, roomy: 1.12 };

/** Appearance options that are not colors: scale, corners, glow, font, animations, sidebar. */
export function applyLook(l: LookSettings): void {
  const root = document.documentElement;
  const st = root.style;
  const [sm, md, lg] = RADII[l.cornerStyle] ?? RADII.normal;
  st.setProperty('--r-sm', `${sm}px`);
  st.setProperty('--r-md', `${md}px`);
  st.setProperty('--r-lg', `${lg}px`);
  st.setProperty('--font-scale', String((l.fontScale ?? 100) / 100));
  st.setProperty('--border-w', `${l.borderWidth ?? 1}px`);
  const e = Math.max(0, Math.min(100, l.elevation ?? 100)) / 100;
  st.setProperty('--shadow', `0 ${(10 * e).toFixed(1)}px ${(30 * e).toFixed(1)}px rgba(0, 0, 0, ${(0.45 * e).toFixed(3)})`);
  for (const mode of ['glow', 'lift', 'none']) root.classList.toggle(`hover-${mode}`, l.hoverEffect === mode);
  for (const mode of ['solid', 'outline', 'soft']) root.classList.toggle(`btn-${mode}`, l.buttonStyle === mode);
  for (const mode of ['gradient', 'solid', 'glass']) root.classList.toggle(`titlebar-${mode}`, l.titlebarStyle === mode);
  for (const mode of ['gradient', 'solid', 'transparent']) root.classList.toggle(`sidebar-${mode}`, l.sidebarStyle === mode);
  for (const mode of ['bar', 'pill', 'underline']) root.classList.toggle(`nav-${mode}`, l.navHighlight === mode);
  for (const mode of ['thin', 'normal', 'hidden']) root.classList.toggle(`scroll-${mode}`, l.scrollbarStyle === mode);
  root.classList.toggle('no-tagline', !l.showTagline);
  const g = Math.max(0, Math.min(100, l.glow)) / 100;
  st.setProperty('--glow', `0 0 14px rgba(var(--accent-rgb), ${(0.22 * g).toFixed(3)})`);
  st.setProperty('--glow-strong', `0 0 20px rgba(var(--accent-rgb), ${(0.42 * g).toFixed(3)})`);
  const font = l.fontMode === 'clean'
    ? "'Rubik', system-ui, -apple-system, 'Segoe UI', sans-serif"
    : "'ChaldPixel', 'Rubik', system-ui, -apple-system, 'Segoe UI', sans-serif";
  st.setProperty('--font-head', font);
  st.setProperty('--font-body', font);
  st.setProperty('--t-fast', l.animations ? '0.15s ease' : '0s');
  st.setProperty('--t-med', l.animations ? '0.25s ease' : '0s');
  st.setProperty('--density', String(DENSITY[l.density] ?? 1));
  for (const mode of ['compact', 'normal', 'roomy']) root.classList.toggle(`density-${mode}`, l.density === mode);
  st.setProperty('--titlebar-h', 'calc(64px * var(--density))');
  st.setProperty('--sidebar-w', l.compactSidebar ? '76px' : `calc(${l.sidebarWidth ?? 232}px * var(--density))`);
  root.classList.toggle('compact-side', l.compactSidebar);
  root.classList.toggle('side-right', l.sidebarSide === 'right');
  for (const side of ['left', 'bottom', 'hidden']) root.classList.toggle(`panel-${side}`, l.panelSide === side);
  st.setProperty('--panel-w', `${l.panelWidth}px`);
  root.classList.toggle('no-status', !l.showStatusBar);
  st.setProperty('--statusbar-h', l.showStatusBar ? 'calc(44px * var(--density))' : '0px');
  let css = document.getElementById('chald-custom-css');
  if (!css) { css = document.createElement('style'); css.id = 'chald-custom-css'; document.head.appendChild(css); }
  css.textContent = l.customCss ?? '';
  window.chald?.setZoom?.(l.uiScale / 100);
}

/** The look of a fresh install. The new design always runs on it: its own options live on the home screen. */
export const NEUTRAL_LOOK: LookSettings = {
  uiScale: 100, cornerStyle: 'normal', density: 'normal', glow: 100, fontScale: 100, borderWidth: 1, elevation: 100,
  hoverEffect: 'glow', buttonStyle: 'solid', titlebarStyle: 'gradient', sidebarStyle: 'gradient', navHighlight: 'bar',
  scrollbarStyle: 'thin', showTagline: true, fontMode: 'pixel', animations: true, compactSidebar: false, sidebarWidth: 232,
  sidebarSide: 'left', panelSide: 'right', panelWidth: 380, showStatusBar: true, customCss: '',
};

/**
 * Old-design appearance settings (scale, corners, fonts, sidebar, side panel, custom CSS, ...).
 * They are only honoured by the old 1.1.0 design; in the new design they are switched off
 * (the saved values stay untouched and come back when the old design is selected again).
 */
export const lookFromSettings = (s: AppSettings): LookSettings => isNewDesign(s.homeStyle) ? { ...NEUTRAL_LOOK } : ({
  uiScale: s.uiScale, cornerStyle: s.cornerStyle, density: s.density ?? 'normal', glow: s.glow,
  fontScale: s.fontScale ?? 100, borderWidth: s.borderWidth ?? 1, elevation: s.elevation ?? 100,
  hoverEffect: s.hoverEffect ?? 'glow', buttonStyle: s.buttonStyle ?? 'solid',
  titlebarStyle: s.titlebarStyle ?? 'gradient', sidebarStyle: s.sidebarStyle ?? 'gradient',
  navHighlight: s.navHighlight ?? 'bar', scrollbarStyle: s.scrollbarStyle ?? 'thin', showTagline: s.showTagline ?? true,
  fontMode: s.fontMode, animations: s.animations, compactSidebar: s.compactSidebar, sidebarWidth: s.sidebarWidth ?? 232,
  sidebarSide: s.sidebarSide, panelSide: s.panelSide, panelWidth: s.panelWidth, showStatusBar: s.showStatusBar, customCss: s.customCss,
});
