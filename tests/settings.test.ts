import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { DEFAULT_SETTINGS, SettingsStore } from '../src/main/settings';

let tmp: string;
let file: string;
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-s-'));
  file = path.join(tmp, 'settings.json');
});
afterEach(async () => fs.rm(tmp, { recursive: true, force: true }));

describe('SettingsStore', () => {
  it('returns defaults and persists changes across restarts', async () => {
    const a = new SettingsStore(file);
    expect(await a.get()).toEqual(DEFAULT_SETTINGS);
    await a.set({ memoryMaxMb: 8192, fullscreen: true });
    const b = new SettingsStore(file);
    expect(await b.get()).toMatchObject({ memoryMaxMb: 8192, fullscreen: true });
  });
  it('rejects invalid values with a clear message', async () => {
    const s = new SettingsStore(file);
    await expect(s.set({ memoryMaxMb: 10 })).rejects.toThrow();
    await expect(s.set({ memoryMinMb: 8000, memoryMaxMb: 2000 })).rejects.toThrow(/Минимум/);
    await expect(s.set({ msClientId: 'nope' })).rejects.toThrow();
    await expect(s.set({ updateRepo: 'no-slash' })).rejects.toThrow();
    await expect(s.set({ downloadThreads: 0 })).rejects.toThrow();
    await expect(s.set({ downloadThreads: 33 })).rejects.toThrow();
    await expect(s.set({ downloadCache: 'yes' })).rejects.toThrow();
  });
  it('persists download threads and cache settings', async () => {
    const s = new SettingsStore(file);
    await s.set({ downloadThreads: 4, downloadCache: false });
    expect(await new SettingsStore(file).get()).toMatchObject({ downloadThreads: 4, downloadCache: false });
  });
  it('persists a custom home doll skin and rejects malformed data', async () => {
    const s = new SettingsStore(file);
    const skin = 'data:image/png;base64,iVBORw0KGgo=';
    await s.set({ homeSkin: skin, homeSkinVariant: 'slim' });
    expect(await new SettingsStore(file).get()).toMatchObject({ homeSkin: skin, homeSkinVariant: 'slim' });
    await expect(s.set({ homeSkin: 'https://example.com/skin.png' })).rejects.toThrow();
    await expect(s.set({ homeSkinVariant: 'wide' })).rejects.toThrow();
    await s.set({ homeSkin: '', homeSkinVariant: 'classic' });
    expect((await new SettingsStore(file).get()).homeSkin).toBe('');
  });
  it('persists the "do not show repair menu" toggle', async () => {
    const s = new SettingsStore(file);
    expect((await s.get()).dontShowRepairMenu).toBe(false);
    await s.set({ dontShowRepairMenu: true });
    expect((await new SettingsStore(file).get()).dontShowRepairMenu).toBe(true);
  });
  it('persists the new-design home background and layout', async () => {
    const s = new SettingsStore(file);
    await s.set({
      homeStyle: 'unified',
      homeBgImage: 'bg1',
      homeBgDim: 55,
      homeBgBlur: 12,
      homeBgFit: 'contain',
      homeBgPosition: 'top',
      homeBgSaturation: 140,
      homeBgBrightness: 90,
      homeBgHue: 180,
      homeBgMotion: true,
      homeTileSize: 'large',
      homeGlow: 45,
      homeShowHero: false,
      homeRailTiles: ['wardrobe', 'modrinth'],
      homeBottomTiles: ['friends', 'mods', 'ai', 'support'],
      homeSideOrder: ['status', 'recent', 'sections'],
    });
    expect(await new SettingsStore(file).get()).toMatchObject({
      homeBgImage: 'bg1',
      homeBgDim: 55,
      homeBgBlur: 12,
      homeBgFit: 'contain',
      homeBgPosition: 'top',
      homeBgSaturation: 140,
      homeBgBrightness: 90,
      homeBgHue: 180,
      homeBgMotion: true,
      homeTileSize: 'large',
      homeGlow: 45,
      homeShowHero: false,
      homeRailTiles: ['wardrobe', 'modrinth'],
      homeBottomTiles: ['friends', 'mods', 'ai', 'support'],
      homeSideOrder: ['status', 'recent', 'sections'],
    });
  });
  it('rejects invalid new-design home values', async () => {
    const s = new SettingsStore(file);
    await expect(s.set({ homeBgImage: 'bad/id' })).rejects.toThrow();
    await expect(s.set({ homeBgDim: 90 })).rejects.toThrow();
    await expect(s.set({ homeBgFit: 'zoom' })).rejects.toThrow();
    await expect(s.set({ homeTileSize: 'huge' })).rejects.toThrow();
    await expect(s.set({ homeGlow: 120 })).rejects.toThrow();
    await expect(s.set({ homeRailTiles: ['unknown'] })).rejects.toThrow();
    await expect(s.set({ homeSideOrder: ['unknown'] })).rejects.toThrow();
  });
  it('rejects unknown keys and relative paths', async () => {
    const s = new SettingsStore(file);
    await expect(s.set({ evil: 1 })).rejects.toThrow();
    await expect(s.set({ instancesDir: 'relative/dir' })).rejects.toThrow(/абсолютным/);
    await expect(s.set({ javaPath: 'java' })).rejects.toThrow();
  });
  it('survives a corrupted file', async () => {
    await fs.writeFile(file, '{broken');
    expect(await new SettingsStore(file).get()).toEqual(DEFAULT_SETTINGS);
  });
  it('drops invalid stored values back to defaults', async () => {
    await fs.writeFile(file, JSON.stringify({ memoryMaxMb: 1 }));
    expect((await new SettingsStore(file).get()).memoryMaxMb).toBe(DEFAULT_SETTINGS.memoryMaxMb);
  });
});
