import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { serverCreateSchema, serverUpdateSchema } from '../src/shared/schemas';
import { SERVER_CORES } from '../src/shared/types';
import { isClientOnlyMod } from '../src/shared/serverSync';
import { SERVER_PRESETS, serverPreset, isEditableConfigFile } from '../src/shared/serverConfig';
import { propertiesWith, syncInstanceContent, syncInstanceContentDetailed } from '../src/main/serverHost';
import { applyConfigPreset, listConfigFiles, readConfigFile, writeConfigFile } from '../src/main/serverConfig';
import { ServerStore } from '../src/main/serverStore';

describe('local server configuration', () => {
  it('forces online-mode off and keeps unrelated properties', () => {
    const props = propertiesWith(
      'server-port=1234\nmotd=Old\nview-distance=10\n',
      {
        'online-mode': 'false',
        'level-name': 'my world',
        'server-port': '25565',
        'motd': 'ChaldLauncher',
      },
    );
    expect(props).toContain('online-mode=false');
    expect(props).toContain('level-name=my world');
    expect(props).toContain('server-port=25565');
    expect(props).toContain('view-distance=10');
    expect(props).toContain('motd=ChaldLauncher');
    expect(props).not.toContain('server-port=1234');
    expect(props).not.toContain('motd=Old');
  });

  it('handles comments, spaces and duplicate keys without duplicating managed ones', () => {
    const props = propertiesWith(
      '# comment\n server-port = 1111 \nonline-mode=true\nonline-mode=true\n',
      { 'online-mode': 'false', 'server-port': '25565' },
    );
    expect(props.match(/online-mode=/g)).toHaveLength(1);
    expect(props.match(/server-port=/g)).toHaveLength(1);
    expect(props).not.toContain('# comment');
    expect(props).toContain('online-mode=false');
  });

  it('copies quests, configs and every other instance file but not saves or jars', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-instance-sync-'));
    try {
      const gameDir = path.join(dir, 'instance', '.minecraft');
      const server = path.join(dir, 'servers', 'one');
      await fs.mkdir(path.join(gameDir, 'config', 'ftbquests', 'quests'), { recursive: true });
      await fs.mkdir(path.join(gameDir, 'mods'), { recursive: true });
      await fs.mkdir(path.join(gameDir, 'saves', 'World'), { recursive: true });
      await fs.writeFile(path.join(gameDir, 'config', 'ftbquests', 'quests', 'main.snbt'), 'quest');
      await fs.writeFile(path.join(gameDir, 'mods', 'jei.jar'), 'mod');
      await fs.writeFile(path.join(gameDir, 'saves', 'World', 'level.dat'), 'level');
      await fs.writeFile(path.join(gameDir, 'server.properties'), 'online-mode=true');

      const copied = await syncInstanceContent(gameDir, server);

      expect(copied).toEqual(expect.arrayContaining(['config', 'mods']));
      expect(copied).not.toContain('saves');
      expect(await fs.readFile(path.join(server, 'config', 'ftbquests', 'quests', 'main.snbt'), 'utf8')).toBe('quest');
      expect(await fs.readFile(path.join(server, 'mods', 'jei.jar'), 'utf8')).toBe('mod');
      expect(await fs.stat(path.join(server, 'saves')).catch(() => null)).toBeNull();
      expect(await fs.stat(path.join(server, 'server.properties')).catch(() => null)).toBeNull();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('skips render-only mods but keeps ordinary mods with similar names', () => {
    expect(isClientOnlyMod('Oculus-1.20.1.jar')).toBe(true);
    expect(isClientOnlyMod('Iris-1.7.1.jar')).toBe(true);
    expect(isClientOnlyMod('Embeddium-0.3.31.jar')).toBe(true);
    expect(isClientOnlyMod('Sodium Extra 1.20.1.jar')).toBe(true);
    expect(isClientOnlyMod("Xaero's Minimap 24.0.jar")).toBe(true);
    expect(isClientOnlyMod('Cubes Without Borders-forge.jar')).toBe(true);
    expect(isClientOnlyMod('ItemPhysicLite.jar')).toBe(true);
    expect(isClientOnlyMod('my-iris-modpack-core.jar')).toBe(false);
    expect(isClientOnlyMod('jei-1.20.1.jar')).toBe(false);
  });

  it('copies only once, keeps local edits, and removes client mods from old server folders', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-sync-incremental-'));
    try {
      const gameDir = path.join(dir, 'instance', '.minecraft');
      const server = path.join(dir, 'servers', 'one');
      await fs.mkdir(path.join(gameDir, 'mods'), { recursive: true });
      await fs.mkdir(path.join(gameDir, 'config'), { recursive: true });
      await fs.writeFile(path.join(gameDir, 'mods', 'jei.jar'), 'mod');
      await fs.writeFile(path.join(gameDir, 'config', 'options.txt'), 'gui:0');
      // a client-only jar left over from an older launcher version
      await fs.mkdir(path.join(server, 'mods'), { recursive: true });
      await fs.writeFile(path.join(server, 'mods', 'Oculus.jar'), 'old');

      const first = await syncInstanceContentDetailed(gameDir, server);
      expect(first.result.copied).toBe(2);
      expect(first.result.skippedMods).toContain('Oculus.jar');
      expect(await fs.stat(path.join(server, 'mods', 'Oculus.jar')).catch(() => null)).toBeNull();

      const second = await syncInstanceContentDetailed(gameDir, server);
      expect(second.result.copied).toBe(0);
      expect(second.result.updated).toBe(0);
      expect(second.touched).toEqual([]);

      const edited = path.join(server, 'config', 'options.txt');
      await fs.writeFile(edited, 'gui:9');
      // Make the edit unambiguous on filesystems with coarse timestamps (Windows CI can
      // report the same mtime for a copy and an immediate write).
      const later = new Date(Date.now() + 60_000);
      await fs.utimes(edited, later, later);
      const third = await syncInstanceContentDetailed(gameDir, server);
      expect(third.result.preserved).toBe(1);
      expect(await fs.readFile(path.join(server, 'config', 'options.txt'), 'utf8')).toBe('gui:9');

      const forced = await syncInstanceContentDetailed(gameDir, server, true);
      expect(forced.result.updated).toBe(1);
      expect(await fs.readFile(path.join(server, 'config', 'options.txt'), 'utf8')).toBe('gui:0');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('applies presets offline-only and exposes editable configs without path escapes', async () => {
    for (const preset of SERVER_PRESETS) {
      expect(preset.properties['online-mode']).toBe('false');
      expect(serverPreset(preset.id)).toBe(preset);
    }
    expect(serverPreset('hack')).toBeNull();
    expect(isEditableConfigFile('server.properties')).toBe(true);
    expect(isEditableConfigFile('config/ftbquests.properties')).toBe(true);
    expect(isEditableConfigFile('eula.txt')).toBe(false);
    expect(isEditableConfigFile('server.jar')).toBe(false);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-config-'));
    try {
      await fs.mkdir(path.join(dir, 'config'), { recursive: true });
      await fs.writeFile(path.join(dir, 'server.properties'), 'online-mode=true\nmotd=Old\nview-distance=10\n');
      await fs.writeFile(path.join(dir, 'config', 'custom.json'), '{"x":1}');
      await applyConfigPreset(dir, 'offline');
      const text = await readConfigFile(dir, 'server.properties');
      expect(text).toContain('online-mode=false');
      expect(text).toContain('view-distance=10');
      expect(text).toContain('motd=Old');
      expect(await fs.readFile(path.join(dir, 'eula.txt'), 'utf8')).toContain('eula=true');

      await writeConfigFile(dir, 'config/custom.json', '{"x":2}');
      expect(await readConfigFile(dir, 'config/custom.json')).toBe('{"x":2}');
      const files = await listConfigFiles(dir);
      expect(files.map((f) => f.name)).toEqual(['config/custom.json', 'server.properties']);
      await expect(readConfigFile(dir, '../../etc/passwd')).rejects.toMatchObject({ code: 'SERVER_CONFIG_FILE' });
      await expect(applyConfigPreset(dir, 'hack')).rejects.toMatchObject({ code: 'SERVER_PRESET' });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('persistent server configuration', () => {
  it('accepts every supported core and defaults to a shared world', () => {
    for (const core of SERVER_CORES) {
      const parsed = serverCreateSchema.parse({
        name: 'Test', instanceId: 'survival', world: 'World One', core: core.id, port: 25566,
      });
      expect(parsed.core).toBe(core.id);
      expect(parsed.sharedWorld).toBe(true);
      expect(parsed.cpuLimit).toBeNull();
      expect(parsed.memoryLimitMb).toBeNull();
      expect(parsed.diskLimitGb).toBeNull();
    }
    expect(() => serverCreateSchema.parse({
      name: 'Test', instanceId: 'survival', world: 'World', core: 'unknown', port: 25566,
    })).toThrow();
  });

  it('accepts an explicit Minecraft version and live limit edits', () => {
    const parsed = serverCreateSchema.parse({
      name: 'Test', instanceId: 'survival', world: 'World', core: 'neoforge', version: '1.21.1', port: 25566,
    });
    expect(parsed.version).toBe('1.21.1');
    expect(() => serverCreateSchema.parse({
      name: 'Test', instanceId: 'survival', world: 'World', core: 'paper', version: '../bad', port: 25566,
    })).toThrow();
    expect(serverUpdateSchema.parse({
      id: 'test-a1b2c3', version: '1.20.1', cpuLimit: 50, memoryLimitMb: 4096, diskLimitGb: 10,
    })).toMatchObject({ version: '1.20.1', cpuLimit: 50 });
  });

  it('stores definitions in servers.json and refuses a duplicate port', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chald-servers-'));
    try {
      const file = path.join(dir, 'servers.json');
      const input = serverCreateSchema.parse({
        name: 'My Server', instanceId: 'survival', world: 'World One', core: 'paper', version: '1.21.1', port: 25566, sharedWorld: true,
        cpuLimit: 40, memoryLimitMb: 4096, diskLimitGb: 20,
      });
      const store = new ServerStore(file);
      const created = await store.create(input);
      expect(created.id).toMatch(/^my-server-[a-f0-9]{6}$/);
      expect(created.name).toBe('My Server');
      expect(created.version).toBe('1.21.1');
      expect(created.cpuLimit).toBe(40);
      const updated = await store.update({ id: created.id, version: '1.20.1', cpuLimit: 60 });
      expect(updated.version).toBe('1.20.1');
      expect(updated.cpuLimit).toBe(60);
      expect(updated.memoryLimitMb).toBe(4096);
      await expect(store.create({ ...input, name: 'Other' })).rejects.toMatchObject({ code: 'SERVER_PORT_USED' });

      const reloaded = new ServerStore(file);
      expect(await reloaded.list()).toEqual([updated]);
      await reloaded.remove(created.id);
      expect(await new ServerStore(file).list()).toEqual([]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
