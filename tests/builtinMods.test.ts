import { describe, expect, it } from 'vitest';
import { BUILTIN_MODS, builtinModsFor, compareVersions } from '../src/shared/builtinMods';

describe('built-in mods', () => {
  it('ships chaldhud for NeoForge 1.21.1 only', () => {
    expect(builtinModsFor('1.21.1', 'neoforge', '21.1.268').map((m) => m.id)).toEqual(['chaldhud']);
    expect(builtinModsFor('1.20.1', 'neoforge', '21.1.268')).toEqual([]);
    expect(builtinModsFor('1.21.1', 'forge', '21.1.268')).toEqual([]);
    expect(builtinModsFor('1.21.1', 'neoforge', '21.1.100')).toEqual([]);
  });

  it('has a checksum and a release URL for every bundled jar', () => {
    for (const mod of BUILTIN_MODS) {
      expect(mod.url).toMatch(/^https:\/\/github\.com\//);
      expect(mod.sha1).toMatch(/^[0-9a-f]{40}$/);
      expect(mod.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(mod.size).toBeGreaterThan(0);
    }
  });

  it('compares loader versions segment by segment', () => {
    expect(compareVersions('21.1.268', '21.1.233')).toBeGreaterThan(0);
    expect(compareVersions('21.1.100', '21.1.233')).toBeLessThan(0);
    expect(compareVersions('', '21.1.233')).toBeLessThan(0);
  });
});
