import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearHeroCache,
  heroCacheKey,
  readHeroCache,
  updateHeroSkinCache,
  writeHeroCache,
} from '../src/renderer/heroSkinCache';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const CAPE = 'data:image/png;base64,iVBORw0KGgo=';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
  clear() { this.map.clear(); }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  get length() { return this.map.size; }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: new MemoryStorage(),
    configurable: true,
  });
});

describe('hero skin cache', () => {
  it('keeps the doll per account', () => {
    expect(heroCacheKey('uuid-a')).not.toBe(heroCacheKey('uuid-b'));
    writeHeroCache('uuid-a', { skin: { dataUrl: PNG, variant: 'slim' }, cape: CAPE });
    expect(readHeroCache('uuid-a')).toEqual({ skin: { dataUrl: PNG, variant: 'slim' }, cape: CAPE });
    expect(readHeroCache('uuid-b')).toBeNull();
  });

  it('remembers that an account has no skin instead of showing Steve next time', () => {
    writeHeroCache('uuid-a', { skin: null, cape: null });
    expect(readHeroCache('uuid-a')).toEqual({ skin: null, cape: null });
  });

  it('ignores corrupted entries and the old global cache', () => {
    localStorage.setItem(heroCacheKey('uuid-a')!, 'not json');
    expect(readHeroCache('uuid-a')).toBeNull();
    localStorage.setItem('chald.home.hero.v4', JSON.stringify({ skin: { dataUrl: PNG, variant: 'classic' } }));
    expect(readHeroCache('uuid-a')).toBeNull();
  });

  it('updates only the doll and keeps the cached cape', () => {
    writeHeroCache('uuid-a', { skin: { dataUrl: PNG, variant: 'classic' }, cape: CAPE });
    updateHeroSkinCache('uuid-a', { dataUrl: PNG, variant: 'slim' });
    expect(readHeroCache('uuid-a')).toEqual({ skin: { dataUrl: PNG, variant: 'slim' }, cape: CAPE });
  });

  it('can clear one account without touching another', () => {
    writeHeroCache('uuid-a', { skin: { dataUrl: PNG, variant: 'classic' }, cape: null });
    writeHeroCache('uuid-b', { skin: { dataUrl: PNG, variant: 'classic' }, cape: null });
    clearHeroCache('uuid-a');
    expect(readHeroCache('uuid-a')).toBeNull();
    expect(readHeroCache('uuid-b')).not.toBeNull();
  });
});
