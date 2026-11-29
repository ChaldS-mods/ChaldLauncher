/**
 * Built-in launcher looks.
 *
 * A preset is only an appearance patch: it never touches the user's background picture, saved
 * custom CSS/HTML, hidden tabs or account/game settings. That way applying one is safe and easy
 * to undo with another preset, while all finer sliders remain available below.
 */

import type { AppSettings } from './types';
import { DEFAULT_THEME, type ThemeColors } from './theme';

export type LauncherPresetPatch = Pick<
  AppSettings,
  | 'themeBg'
  | 'themeAccent'
  | 'themeSecondary'
  | 'themeHighlight'
  | 'uiScale'
  | 'cornerStyle'
  | 'density'
  | 'panelOpacity'
  | 'accentStrength'
  | 'glow'
  | 'fontMode'
  | 'animations'
  | 'compactSidebar'
  | 'sidebarWidth'
  | 'bgOpacity'
  | 'bgDim'
  | 'bgBlur'
  | 'bgPanelBlur'
  | 'bgFit'
  | 'bgPosition'
>;

type LookRest = Omit<
  LauncherPresetPatch,
  'themeBg' | 'themeAccent' | 'themeSecondary' | 'themeHighlight'
>;

export interface LauncherPreset {
  id: string;
  /** i18n key under settings.preset.* */
  labelKey: string;
  patch: LauncherPresetPatch;
}

/** Neutral baseline. Every preset starts here and overrides only what makes it distinct. */
const BASE: LookRest = {
  uiScale: 100,
  cornerStyle: 'normal',
  density: 'normal',
  panelOpacity: 100,
  accentStrength: 100,
  glow: 100,
  fontMode: 'pixel',
  animations: true,
  compactSidebar: false,
  sidebarWidth: 232,
  bgOpacity: 100,
  bgDim: 35,
  bgBlur: 0,
  bgPanelBlur: 12,
  bgFit: 'cover',
  bgPosition: 'center',
};

function look(colors: ThemeColors, rest: Partial<LookRest> = {}): LauncherPresetPatch {
  return {
    themeBg: colors.bg,
    themeAccent: colors.accent,
    themeSecondary: colors.secondary,
    themeHighlight: colors.highlight,
    ...BASE,
    ...rest,
  };
}

export const LAUNCHER_PRESETS: LauncherPreset[] = [
  {
    id: 'chald',
    labelKey: 'settings.preset.chald',
    patch: look(DEFAULT_THEME),
  },
  {
    id: 'midnight',
    labelKey: 'settings.preset.midnight',
    patch: look(
      { bg: '#050a1f', accent: '#4d8dff', secondary: '#6a5cff', highlight: '#8fd0ff' },
      { cornerStyle: 'round', panelOpacity: 92, glow: 55, fontMode: 'clean', bgOpacity: 85, bgDim: 40, bgPanelBlur: 16, sidebarWidth: 244 },
    ),
  },
  {
    id: 'neon',
    labelKey: 'settings.preset.neon',
    patch: look(
      { bg: '#0b0416', accent: '#b026ff', secondary: '#00e5ff', highlight: '#ff4fd8' },
      {
        uiScale: 95, cornerStyle: 'round', density: 'compact', panelOpacity: 78, glow: 90,
        compactSidebar: true, sidebarWidth: 200, bgOpacity: 70, bgDim: 45, bgBlur: 4, bgPanelBlur: 20,
      },
    ),
  },
  {
    id: 'emerald',
    labelKey: 'settings.preset.emerald',
    patch: look(
      { bg: '#03130e', accent: '#28d17c', secondary: '#2f9e8f', highlight: '#6bffc0' },
      { cornerStyle: 'sharp', accentStrength: 80, panelOpacity: 96, glow: 30, fontMode: 'clean', animations: false, bgOpacity: 90, bgDim: 45, bgPanelBlur: 10 },
    ),
  },
  {
    id: 'sunset',
    labelKey: 'settings.preset.sunset',
    patch: look(
      { bg: '#170a05', accent: '#ff8a2b', secondary: '#e0a030', highlight: '#ffc266' },
      { uiScale: 105, cornerStyle: 'round', density: 'roomy', panelOpacity: 90, glow: 65, bgOpacity: 80, bgPanelBlur: 14, sidebarWidth: 250 },
    ),
  },
  {
    id: 'mono',
    labelKey: 'settings.preset.mono',
    patch: look(
      { bg: '#0b0d10', accent: '#9aa7b4', secondary: '#6b8cae', highlight: '#d6e2ee' },
      {
        uiScale: 95, cornerStyle: 'sharp', density: 'compact', glow: 0, accentStrength: 45,
        fontMode: 'clean', animations: false, compactSidebar: true, sidebarWidth: 196,
        bgDim: 50, bgPanelBlur: 0,
      },
    ),
  },
  {
    id: 'glass',
    labelKey: 'settings.preset.glass',
    patch: look(
      { bg: '#04131f', accent: '#00d5ff', secondary: '#4f9dff', highlight: '#a8f0ff' },
      {
        cornerStyle: 'round', panelOpacity: 60, glow: 50, fontMode: 'clean',
        bgOpacity: 60, bgDim: 25, bgBlur: 6, bgPanelBlur: 26,
      },
    ),
  },
  {
    id: 'cosmos',
    labelKey: 'settings.preset.cosmos',
    patch: look(
      { bg: '#030616', accent: '#5d7bff', secondary: '#8339ff', highlight: '#9fd8ff' },
      {
        cornerStyle: 'round', panelOpacity: 80, accentStrength: 95, glow: 70, fontMode: 'clean',
        sidebarWidth: 240, bgOpacity: 75, bgDim: 30, bgBlur: 2, bgPanelBlur: 18, bgPosition: 'top',
      },
    ),
  },
  {
    id: 'terminal',
    labelKey: 'settings.preset.terminal',
    patch: look(
      { bg: '#020a05', accent: '#39ff88', secondary: '#2f9e5f', highlight: '#b6ffd0' },
      {
        uiScale: 95, cornerStyle: 'sharp', density: 'compact', panelOpacity: 92, glow: 35,
        animations: false, compactSidebar: true, sidebarWidth: 200,
        bgOpacity: 90, bgDim: 55, bgPanelBlur: 6, bgFit: 'tile',
      },
    ),
  },
];

/** True when every appearance field of the preset currently matches the draft. */
export function presetMatches<T extends Partial<LauncherPresetPatch>>(preset: LauncherPreset, value: T): boolean {
  return (Object.entries(preset.patch) as [keyof LauncherPresetPatch, unknown][])
    .every(([key, expected]) => value[key] === expected);
}
