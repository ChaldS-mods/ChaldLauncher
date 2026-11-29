import { describe, expect, it } from 'vitest';
import { appSettingsSchema, appSettingsPatchSchema } from '../src/shared/schemas';
import { DEFAULT_SETTINGS } from '../src/main/settings';
import { LAUNCHER_PRESETS, presetMatches } from '../src/shared/presets';
import { contrast, DEFAULT_THEME, deriveTheme, effectiveBg, isDefaultTheme, luminance, parseHex, THEME_PRESETS, toHex } from '../src/shared/theme';

describe('theme', () => {
  it('hex round-trips and defaults are valid settings', () => {
    expect(toHex(parseHex('#00acff'))).toBe('#00acff');
    expect(appSettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
    expect(isDefaultTheme({ ...DEFAULT_THEME, accent: '#00ACFF' })).toBe(true);
  });
  it('rejects malformed colors', () => {
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, themeAccent: 'red' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, themeBg: '#fff' }).success).toBe(false);
  });
  it('a light background is darkened', () => {
    expect(luminance(effectiveBg('#ffffff'))).toBeLessThanOrEqual(0.1);
    expect(toHex(effectiveBg('#020d18'))).toBe('#020d18');
  });
  it('a dark accent is lightened until it reads on the background', () => {
    const v = deriveTheme({ ...DEFAULT_THEME, accent: '#101030' });
    expect(contrast(parseHex(v['--accent']!), parseHex(v['--bg']!))).toBeGreaterThanOrEqual(3);
  });
  it('every preset yields all variables, dark surfaces and legible text', () => {
    for (const p of THEME_PRESETS) {
      const v = deriveTheme(p.colors);
      for (const k of ['--bg', '--surface', '--accent', '--text', '--accent-rgb', '--glow']) expect(v[k]).toBeTruthy();
      expect(contrast(parseHex(v['--text']!), parseHex(v['--surface']!))).toBeGreaterThan(7);
      expect(contrast(parseHex(v['--text-faint']!), parseHex(v['--bg']!))).toBeGreaterThan(3);
    }
  });
  it('default colors derive close to the hand-made palette', () => {
    const v = deriveTheme(DEFAULT_THEME);
    const near = (a: string, b: string) => parseHex(a).every((x, i) => Math.abs(x - parseHex(b)[i]!) < 16);
    expect(near(v['--surface']!, '#041827')).toBe(true);
    expect(near(v['--surface-3']!, '#0a3050')).toBe(true);
    expect(near(v['--text']!, '#e6f4ff')).toBe(true);
  });
  it('built-in launcher presets are valid patches and produce readable themes', () => {
    expect(LAUNCHER_PRESETS.length).toBeGreaterThan(3);
    for (const preset of LAUNCHER_PRESETS) {
      expect(appSettingsPatchSchema.safeParse(preset.patch).success).toBe(true);
      expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...preset.patch }).success).toBe(true);
      const vars = deriveTheme(preset.patch, preset.patch.accentStrength);
      expect(contrast(parseHex(vars['--text']!), parseHex(vars['--surface']!))).toBeGreaterThan(7);
      expect(presetMatches(preset, preset.patch)).toBe(true);
    }
  });
  it('a preset does not match when one appearance field is changed', () => {
    const preset = LAUNCHER_PRESETS[0]!;
    expect(presetMatches(preset, { ...preset.patch, glow: preset.patch.glow + 5 })).toBe(false);
  });
  it('validates the new look and background fields', () => {
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, accentStrength: 20 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, sidebarWidth: 100 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, bgFit: 'repeat' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, bgPosition: 'middle' }).success).toBe(false);
    expect(appSettingsPatchSchema.safeParse({ accentStrength: 50, bgFit: 'tile', bgPosition: 'left' }).success).toBe(true);
  });
  it('lower accent strength mutes the accent but keeps it readable', () => {
    const strong = deriveTheme(DEFAULT_THEME, 100);
    const muted = deriveTheme(DEFAULT_THEME, 30);
    expect(muted['--accent']).not.toBe(strong['--accent']);
    expect(contrast(parseHex(muted['--accent']!), parseHex(muted['--bg']!))).toBeGreaterThanOrEqual(3);
    expect(contrast(parseHex(muted['--text']!), parseHex(muted['--surface']!))).toBeGreaterThan(7);
  });
  it('validates the fine-detail switches', () => {
    const base = DEFAULT_SETTINGS;
    expect(appSettingsSchema.safeParse({ ...base, fontScale: 60 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, borderWidth: 9 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, elevation: 200 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, hoverEffect: 'bounce' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, buttonStyle: 'neon' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, titlebarStyle: 'wood' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, sidebarStyle: 'wood' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, navHighlight: 'flash' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, scrollbarStyle: 'wide' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, bgSaturation: 300 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, bgBrightness: 20 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...base, bgHue: 400 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({
      ...base, fontScale: 125, borderWidth: 0, elevation: 0, hoverEffect: 'lift', buttonStyle: 'soft',
      titlebarStyle: 'glass', sidebarStyle: 'transparent', navHighlight: 'pill', scrollbarStyle: 'hidden',
      showTagline: false, bgSaturation: 200, bgBrightness: 150, bgHue: 360, bgMotion: true,
    }).success).toBe(true);
    expect(appSettingsPatchSchema.safeParse({ fontScale: 110, bgMotion: true }).success).toBe(true);
  });
});
