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
exports.installBuiltinMods = installBuiltinMods;
const path = __importStar(require("node:path"));
const builtinMods_1 = require("../shared/builtinMods");
const download_1 = require("./download");
/** Downloads the launcher's own mods into an instance; existing valid copies are kept. */
async function installBuiltinMods(options) {
    const mods = (0, builtinMods_1.builtinModsFor)(options.mcVersion, options.loaderType, options.loaderVersion);
    if (mods.length === 0)
        return [];
    const installed = [];
    for (const mod of mods) {
        options.signal?.throwIfAborted();
        const dest = path.join(options.gameDir, 'mods', mod.file);
        options.onProgress?.(`Устанавливаю ${mod.id}…`);
        const valid = await (0, download_1.isFileValid)(dest, {
            sha1: mod.sha1,
            sha256: mod.sha256,
            size: mod.size,
        });
        if (!valid) {
            await (0, download_1.downloadFile)({
                url: mod.url,
                dest,
                sha1: mod.sha1,
                sha256: mod.sha256,
                size: mod.size,
                purpose: `builtin:${mod.id}`,
            }, { signal: options.signal });
        }
        installed.push(mod.file);
    }
    return installed;
}
//# sourceMappingURL=builtinMods.js.map