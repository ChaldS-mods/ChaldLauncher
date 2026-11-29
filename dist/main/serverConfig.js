"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.configPath = configPath;
exports.listConfigFiles = listConfigFiles;
exports.readConfigFile = readConfigFile;
exports.writeConfigFile = writeConfigFile;
exports.applyConfigPreset = applyConfigPreset;
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const serverConfig_1 = require("../shared/serverConfig");
const properties_1 = require("../shared/properties");
const errors_1 = require("./errors");
const paths_1 = require("./paths");
/** Only files inside the server directory, with an editor-friendly extension and a bounded size. */
function configPath(server, nameRaw) {
    const name = String(nameRaw ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
    if (!name || name.includes('..') || name.startsWith('/') || !(0, serverConfig_1.isEditableConfigFile)(name)) {
        throw new errors_1.AppError('SERVER_CONFIG_FILE', 'Недопустимый файл конфигурации');
    }
    return (0, paths_1.resolveInside)(server, ...name.split('/'));
}
async function listConfigFiles(server) {
    const files = [];
    const root = await fs.readdir(server, { withFileTypes: true }).catch(() => []);
    const candidates = [];
    for (const entry of root) {
        if (entry.isFile() && (0, serverConfig_1.isEditableConfigFile)(entry.name))
            candidates.push(entry.name);
    }
    const configDir = (0, paths_1.resolveInside)(server, 'config');
    const nested = await fs.readdir(configDir, { withFileTypes: true }).catch(() => []);
    for (const entry of nested) {
        if (entry.isFile() && (0, serverConfig_1.isEditableConfigFile)(entry.name))
            candidates.push(`config/${entry.name}`);
    }
    for (const name of candidates.sort()) {
        if (files.length >= 100)
            break;
        const full = configPath(server, name);
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > serverConfig_1.CONFIG_MAX_BYTES)
            continue;
        files.push({ name, content: await fs.readFile(full, 'utf8') });
    }
    return files;
}
async function readConfigFile(server, name) {
    const full = configPath(server, name);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat || !stat.isFile())
        throw new errors_1.AppError('SERVER_CONFIG_FILE', 'Файл конфигурации не найден');
    if (stat.size > serverConfig_1.CONFIG_MAX_BYTES)
        throw new errors_1.AppError('SERVER_CONFIG_LARGE', `Файл больше ${Math.round(serverConfig_1.CONFIG_MAX_BYTES / 1024)} КиБ — открой его в папке сервера.`);
    return fs.readFile(full, 'utf8');
}
async function writeConfigFile(server, name, content) {
    const full = configPath(server, name);
    if (Buffer.byteLength(content, 'utf8') > serverConfig_1.CONFIG_MAX_BYTES) {
        throw new errors_1.AppError('SERVER_CONFIG_LARGE', `Файл больше ${Math.round(serverConfig_1.CONFIG_MAX_BYTES / 1024)} КиБ.`);
    }
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
}
/** Applies a preset to server.properties; every unknown key and every other file stays as is. */
async function applyConfigPreset(server, presetId) {
    const preset = (0, serverConfig_1.serverPreset)(presetId);
    if (!preset)
        throw new errors_1.AppError('SERVER_PRESET', 'Неизвестный пресет конфигурации');
    const file = (0, paths_1.resolveInside)(server, 'server.properties');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    await fs.mkdir(server, { recursive: true });
    await fs.writeFile(file, (0, properties_1.propertiesWith)(current, preset.properties), 'utf8');
    await fs.writeFile((0, paths_1.resolveInside)(server, 'eula.txt'), 'eula=true\n', 'utf8');
    return ['server.properties'];
}
//# sourceMappingURL=serverConfig.js.map