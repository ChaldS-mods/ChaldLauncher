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
exports.isVirtualAssetIndex = isVirtualAssetIndex;
exports.virtualAssetsDir = virtualAssetsDir;
exports.virtualAssetTargets = virtualAssetTargets;
exports.materializeVirtualAssets = materializeVirtualAssets;
exports.missingVirtualAssets = missingVirtualAssets;
const node_fs_1 = require("node:fs");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const paths_1 = require("./paths");
/** Old clients read resources from a plain folder, not from the content-addressed objects store. */
function isVirtualAssetIndex(index) {
    return index.virtual === true || index.map_to_resources === true;
}
function virtualAssetsDir(assetsDir, indexId) {
    return (0, paths_1.resolveInside)(assetsDir, 'virtual', indexId);
}
/** Where each hashed object has to appear for the game to find it by its resource name. */
function virtualAssetTargets(assetsDir, indexId, objects) {
    const root = virtualAssetsDir(assetsDir, indexId);
    return Object.entries(objects).map(([name, object]) => ({
        source: (0, paths_1.resolveInside)(assetsDir, 'objects', object.hash.slice(0, 2), object.hash),
        dest: (0, paths_1.resolveInside)(root, name),
    }));
}
/**
 * Materialise the legacy `assets/virtual/<index>` tree. Hard links are preferred (no duplicate data);
 * a copy is used when links are unavailable (different filesystem, Windows without the right).
 */
async function materializeVirtualAssets(assetsDir, indexId, objects) {
    for (const { source, dest } of virtualAssetTargets(assetsDir, indexId, objects)) {
        try {
            const src = await fs.stat(source);
            const dst = await fs.stat(dest);
            if (dst.size === src.size)
                continue;
        }
        catch {
            /* missing or unreadable: (re)create below */
        }
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.rm(dest, { force: true }); // stale file with the same name but a different size
        try {
            await fs.link(source, dest);
        }
        catch {
            await fs.copyFile(source, dest);
        }
    }
}
/** Used by `verifyInstall`: reports virtual files that were never materialised. */
function missingVirtualAssets(assetsDir, indexId, objects) {
    let missing = 0;
    for (const { dest } of virtualAssetTargets(assetsDir, indexId, objects)) {
        try {
            (0, node_fs_1.statSync)(dest);
        }
        catch {
            missing++;
        }
    }
    return missing;
}
//# sourceMappingURL=legacyAssets.js.map