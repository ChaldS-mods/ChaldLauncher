import { describe, expect, it } from 'vitest';
import { DEFAULT_SKIN_DATA_URL, DEFAULT_SKIN_VARIANT } from '../src/renderer/defaultSkin';

describe('default home doll skin', () => {
  it('is a classic 64×64 PNG', () => {
    expect(DEFAULT_SKIN_VARIANT).toBe('classic');
    const prefix = 'data:image/png;base64,';
    expect(DEFAULT_SKIN_DATA_URL.startsWith(prefix)).toBe(true);
    const png = Buffer.from(DEFAULT_SKIN_DATA_URL.slice(prefix.length), 'base64');
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.readUInt32BE(16)).toBe(64);
    expect(png.readUInt32BE(20)).toBe(64);
  });
});
