import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/main/settings';
import { bgFromSettings, homeBgFromSettings } from '../src/renderer/background';

describe('home background settings', () => {
  it('keeps the old window background for the old design only', () => {
    const old = { ...DEFAULT_SETTINGS, homeStyle: 'stage' as const, bgImage: 'old-bg' };
    const next = { ...DEFAULT_SETTINGS, homeStyle: 'unified' as const, bgImage: 'old-bg' };
    expect(bgFromSettings(old).bgImage).toBe('old-bg');
    expect(bgFromSettings(next).bgImage).toBe('');
  });

  it('uses a separate picture for the new design home', () => {
    const next = {
      ...DEFAULT_SETTINGS,
      homeStyle: 'unified' as const,
      bgImage: 'old-bg',
      homeBgImage: 'home-bg',
      homeBgDim: 55,
      homeBgBlur: 10,
      homeBgFit: 'contain' as const,
      homeBgPosition: 'top' as const,
      homeBgSaturation: 130,
      homeBgBrightness: 90,
      homeBgHue: 180,
      homeBgMotion: true,
    };
    expect(bgFromSettings(next).bgImage).toBe('');
    expect(homeBgFromSettings(next)).toEqual({
      homeBgImage: 'home-bg',
      homeBgDim: 55,
      homeBgBlur: 10,
      homeBgFit: 'contain',
      homeBgPosition: 'top',
      homeBgSaturation: 130,
      homeBgBrightness: 90,
      homeBgHue: 180,
      homeBgMotion: true,
    });
  });
});
