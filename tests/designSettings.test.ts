import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/main/settings';
import {
  accentStrengthFromSettings,
  glassFromSettings,
  lookFromSettings,
  NEUTRAL_LOOK,
  panelOpacityFromSettings,
} from '../src/renderer/theme';
import type { AppSettings } from '../src/shared/types';

/** A user who heavily customised the old (1.1.0) design before switching to the new one. */
const customised = (homeStyle: AppSettings['homeStyle']): AppSettings => ({
  ...DEFAULT_SETTINGS,
  homeStyle,
  uiScale: 120,
  cornerStyle: 'round',
  density: 'roomy',
  glow: 20,
  fontScale: 115,
  borderWidth: 3,
  elevation: 10,
  hoverEffect: 'none',
  buttonStyle: 'outline',
  titlebarStyle: 'glass',
  sidebarStyle: 'transparent',
  navHighlight: 'pill',
  scrollbarStyle: 'hidden',
  showTagline: false,
  fontMode: 'clean',
  animations: false,
  compactSidebar: true,
  sidebarWidth: 300,
  sidebarSide: 'right',
  panelSide: 'bottom',
  panelWidth: 500,
  showStatusBar: false,
  customCss: '.sidebar { background: #000; }',
  panelOpacity: 60,
  accentStrength: 50,
  bgImage: 'old-bg',
  bgOpacity: 50,
});

describe('old design settings are switched off in the new design', () => {
  it('ignores every old appearance option', () => {
    expect(lookFromSettings(customised('unified'))).toEqual(NEUTRAL_LOOK);
    // a missing value (very old settings.json) counts as the new design too
    expect(lookFromSettings({ ...customised('unified'), homeStyle: undefined as unknown as AppSettings['homeStyle'] })).toEqual(NEUTRAL_LOOK);
  });

  it('never applies custom CSS or window zoom in the new design', () => {
    const look = lookFromSettings(customised('unified'));
    expect(look.customCss).toBe('');
    expect(look.uiScale).toBe(100);
  });

  it('keeps panel transparency, accent strength and window glass neutral', () => {
    const next = customised('unified');
    expect(panelOpacityFromSettings(next)).toBe(100);
    expect(accentStrengthFromSettings(next)).toBe(100);
    expect(glassFromSettings(next)).toBe(1);
  });

  it('neutral look equals the defaults of a fresh install', () => {
    expect(lookFromSettings({ ...DEFAULT_SETTINGS, homeStyle: 'stage' })).toEqual(NEUTRAL_LOOK);
  });
});

describe('old design keeps its saved settings', () => {
  it('applies the saved appearance options', () => {
    const old = customised('stage');
    const look = lookFromSettings(old);
    expect(look).toMatchObject({
      uiScale: 120, cornerStyle: 'round', density: 'roomy', fontMode: 'clean', compactSidebar: true,
      sidebarSide: 'right', panelSide: 'bottom', panelWidth: 500, showStatusBar: false,
      customCss: '.sidebar { background: #000; }',
    });
    expect(panelOpacityFromSettings(old)).toBe(60);
    expect(accentStrengthFromSettings(old)).toBe(50);
    expect(glassFromSettings(old)).toBeLessThan(1);
  });

  it('switching design back and forth loses nothing', () => {
    const old = customised('stage');
    const before = lookFromSettings(old);
    lookFromSettings({ ...old, homeStyle: 'unified' });
    expect(lookFromSettings(old)).toEqual(before);
    expect(old.customCss).toBe('.sidebar { background: #000; }');
    expect(old.uiScale).toBe(120);
  });
});
