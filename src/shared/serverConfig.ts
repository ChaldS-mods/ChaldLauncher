/** Editable server files and config presets shared by the renderer and both backends. */

export const CONFIG_MAX_BYTES = 256 * 1024;
export const CONFIG_EXTENSIONS = ['properties', 'txt', 'json', 'yml', 'yaml', 'toml', 'conf'] as const;

/** Server-owned and generated files are never offered in the config editor. */
export const CONFIG_EXCLUDED_NAMES = [
  'chald-server.json',
  'chald-sync.json',
  'eula.txt',
] as const;

export function isEditableConfigFile(name: string): boolean {
  const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
  if (!base || base.startsWith('.')) return false;
  if ((CONFIG_EXCLUDED_NAMES as readonly string[]).includes(base.toLowerCase())) return false;
  const dot = base.lastIndexOf('.');
  if (dot < 1) return false;
  return (CONFIG_EXTENSIONS as readonly string[]).includes(base.slice(dot + 1).toLowerCase());
}

export interface ServerPreset {
  id: string;
  labelKey: string;
  hintKey: string;
  properties: Record<string, string>;
}

/**
 * Presets only touch `server.properties`; every other key the user set stays as it is.
 * `online-mode=false` is mandatory for every preset — local servers never check licences.
 */
export const SERVER_PRESETS: ServerPreset[] = [
  {
    id: 'vanilla',
    labelKey: 'servers.presetVanilla',
    hintKey: 'servers.presetVanillaHint',
    properties: {
      'online-mode': 'false',
      'motd': 'ChaldLauncher',
      'spawn-protection': '0',
    },
  },
  {
    id: 'offline',
    labelKey: 'servers.presetOffline',
    hintKey: 'servers.presetOfflineHint',
    properties: {
      'online-mode': 'false',
      'white-list': 'false',
      'enforce-whitelist': 'false',
      'allow-flight': 'true',
      'spawn-animals': 'true',
    },
  },
  {
    id: 'performance',
    labelKey: 'servers.presetPerformance',
    hintKey: 'servers.presetPerformanceHint',
    properties: {
      'online-mode': 'false',
      'view-distance': '6',
      'simulation-distance': '6',
      'entity-broadcast-range-percentage': '80',
      'network-compression-threshold': '256',
    },
  },
  {
    id: 'creative',
    labelKey: 'servers.presetCreative',
    hintKey: 'servers.presetCreativeHint',
    properties: {
      'online-mode': 'false',
      'gamemode': '1',
      'allow-flight': 'true',
      'enable-command-block': 'true',
      'spawn-protection': '0',
    },
  },
];

export const SERVER_PRESET_IDS = SERVER_PRESETS.map((preset) => preset.id);

export function serverPreset(id: string): ServerPreset | null {
  return SERVER_PRESETS.find((preset) => preset.id === id) ?? null;
}
