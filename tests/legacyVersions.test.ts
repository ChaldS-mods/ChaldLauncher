import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { McVersionEntry } from '../src/shared/types';
import { filterVersions, isOldMcVersion } from '../src/shared/versionList';
import {
  isVirtualAssetIndex, materializeVirtualAssets, missingVirtualAssets, virtualAssetTargets, virtualAssetsDir,
} from '../src/main/legacyAssets';
import { buildLaunchCommand, type LaunchInput } from '../src/main/launchArgs';
import type { VersionJson } from '../src/main/versionJson';
import { compareVersions } from '../src/main/versions';

const versions: McVersionEntry[] = [
  { id: '1.21.1', type: 'release', releaseTime: '2023-10-10T00:00:00+00:00' },
  { id: '1.7.10', type: 'release', releaseTime: '2014-05-14T00:00:00+00:00' },
  { id: '1.6.4', type: 'release', releaseTime: '2013-09-19T00:00:00+00:00' },
  { id: 'b1.7.3', type: 'old_beta', releaseTime: '2011-02-01T00:00:00+00:00' },
  { id: 'a1.0.17_04', type: 'old_alpha', releaseTime: '2010-09-01T00:00:00+00:00' },
  { id: '24w14a', type: 'snapshot', releaseTime: '2024-04-03T00:00:00+00:00' },
];

describe('all Minecraft versions are selectable', () => {
  it('recognises old alpha/beta releases', () => {
    expect(versions.filter(isOldMcVersion).map((v) => v.id)).toEqual(['b1.7.3', 'a1.0.17_04']);
    expect(isOldMcVersion(versions[2]!)).toBe(false);
  });

  it('wizard and change-version dialog keep pre-1.7 versions', () => {
    const shown = filterVersions(versions, { pinned: ['24w14a'] });
    expect(shown.map((v) => v.id)).toEqual(['1.21.1', '1.7.10', '1.6.4', 'b1.7.3', 'a1.0.17_04', '24w14a']);
    expect(filterVersions(versions, { showSnapshots: true }).map((v) => v.id)).toContain('24w14a');
  });

  it('search finds old builds and the Versions page still has its old tab', () => {
    expect(filterVersions(versions, { query: 'b1.' }).map((v) => v.id)).toEqual(['b1.7.3']);
    expect(filterVersions(versions, { filter: 'old' }).map((v) => v.id)).toEqual(['b1.7.3', 'a1.0.17_04']);
    expect(filterVersions(versions, { filter: 'all' })).toHaveLength(versions.length);
  });

  it('old ids sort before modern ones with the existing version comparator', () => {
    expect(compareVersions('1.0', '1.7.10')).toBeLessThan(0);
    expect(compareVersions('1.6.4', '1.7')).toBeLessThan(0);
  });
});

const HASH = 'a'.repeat(40);
const objects = {
  'icons/icon_16x16.png': { hash: HASH, size: 3 },
  'lang/en_US.lang': { hash: HASH, size: 3 },
};

describe('legacy (virtual) assets', () => {
  it('detects both index formats used before 1.7', () => {
    expect(isVirtualAssetIndex({ objects, virtual: true })).toBe(true);
    expect(isVirtualAssetIndex({ objects, map_to_resources: true })).toBe(true);
    expect(isVirtualAssetIndex({ objects })).toBe(false);
  });

  it('maps hashed objects to the resource names the game asks for', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-legacy-js-'));
    try {
      const assets = path.join(root, 'assets');
      const source = path.join(assets, 'objects', HASH.slice(0, 2), HASH);
      await fs.mkdir(path.dirname(source), { recursive: true });
      await fs.writeFile(source, 'png');
      const targets = virtualAssetTargets(assets, 'legacy', objects);
      expect(targets).toHaveLength(2);
      expect(path.relative(virtualAssetsDir(assets, 'legacy'), targets[0]!.dest).split(path.sep).join('/')).toBe('icons/icon_16x16.png');

      expect(missingVirtualAssets(assets, 'legacy', objects)).toBe(2);
      await materializeVirtualAssets(assets, 'legacy', objects);
      expect(missingVirtualAssets(assets, 'legacy', objects)).toBe(0);
      expect(await fs.readFile(path.join(virtualAssetsDir(assets, 'legacy'), 'lang/en_US.lang'), 'utf8')).toBe('png');
      // A second install with the same files must not fail on EEXIST.
      await materializeVirtualAssets(assets, 'legacy', objects);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('passes the virtual folder to a pre-1.7 client as --assetsDir', () => {
    const legacy: VersionJson = {
      id: '1.0', type: 'release', mainClass: 'net.minecraft.launchwrapper.Launch', assets: 'pre-1.6',
      minecraftArguments: '${auth_player_name} ${auth_session} --gameDir ${game_directory} --assetsDir ${game_assets}',
      libraries: [],
    };
    const input: LaunchInput = {
      version: legacy, platform: { name: 'linux', arch: 'x64', version: '6.1' }, javaPath: 'java',
      gameDir: '/g', assetsDir: '/assets', gameAssetsDir: '/assets/virtual/pre-1.6',
      librariesDir: '/l', nativesDir: '/n', clientJar: '/v/1.0.jar',
      auth: { name: 'Steve', uuid: 'u', accessToken: '0', userType: 'legacy' },
      memoryMinMb: 512, memoryMaxMb: 1024, extraJvmArgs: [], resolution: null, fullscreen: false,
      launcherName: 'ChaldLauncher', launcherVersion: '1.1.0',
    };
    const args = buildLaunchCommand(input).args;
    expect(args[args.indexOf('--assetsDir') + 1]).toBe('/assets/virtual/pre-1.6');
  });
});
