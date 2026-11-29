"use strict";
/** Editable server files and config presets shared by the renderer and both backends. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SERVER_PRESET_IDS = exports.SERVER_PRESETS = exports.CONFIG_EXCLUDED_NAMES = exports.CONFIG_EXTENSIONS = exports.CONFIG_MAX_BYTES = void 0;
exports.isEditableConfigFile = isEditableConfigFile;
exports.serverPreset = serverPreset;
exports.CONFIG_MAX_BYTES = 256 * 1024;
exports.CONFIG_EXTENSIONS = ['properties', 'txt', 'json', 'yml', 'yaml', 'toml', 'conf'];
/** Server-owned and generated files are never offered in the config editor. */
exports.CONFIG_EXCLUDED_NAMES = [
    'chald-server.json',
    'chald-sync.json',
    'eula.txt',
];
function isEditableConfigFile(name) {
    const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
    if (!base || base.startsWith('.'))
        return false;
    if (exports.CONFIG_EXCLUDED_NAMES.includes(base.toLowerCase()))
        return false;
    const dot = base.lastIndexOf('.');
    if (dot < 1)
        return false;
    return exports.CONFIG_EXTENSIONS.includes(base.slice(dot + 1).toLowerCase());
}
/**
 * Presets only touch `server.properties`; every other key the user set stays as it is.
 * `online-mode=false` is mandatory for every preset — local servers never check licences.
 */
exports.SERVER_PRESETS = [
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
exports.SERVER_PRESET_IDS = exports.SERVER_PRESETS.map((preset) => preset.id);
function serverPreset(id) {
    return exports.SERVER_PRESETS.find((preset) => preset.id === id) ?? null;
}
//# sourceMappingURL=serverConfig.js.map