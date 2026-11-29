"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isModdedServerCore = exports.SERVER_CORES = exports.LOADERS = void 0;
exports.isLicensedUuid = isLicensedUuid;
exports.mcHeadUrl = mcHeadUrl;
exports.LOADERS = [
    { id: 'vanilla', label: 'Vanilla', implemented: true },
    { id: 'fabric', label: 'Fabric', implemented: true },
    { id: 'quilt', label: 'Quilt', implemented: true },
    { id: 'forge', label: 'Forge', implemented: true },
    { id: 'neoforge', label: 'NeoForge', implemented: true },
];
/** Cores offered in the server creation dialog. Modded cores also reuse the instance's mods. */
exports.SERVER_CORES = [
    { id: 'vanilla', label: 'Vanilla', modded: false },
    { id: 'paper', label: 'Paper', modded: false },
    { id: 'folia', label: 'Folia', modded: false },
    { id: 'purpur', label: 'Purpur', modded: false },
    { id: 'leaf', label: 'Leaf', modded: false },
    { id: 'spigot', label: 'Spigot (BuildTools)', modded: false },
    { id: 'fabric', label: 'Fabric', modded: true },
    { id: 'forge', label: 'Forge', modded: true },
    { id: 'neoforge', label: 'NeoForge', modded: true },
    { id: 'quilt', label: 'Quilt', modded: true },
    { id: 'mohist', label: 'Mohist', modded: true },
    { id: 'magma', label: 'Magma', modded: true },
    { id: 'waterfall', label: 'Waterfall (proxy)', modded: false },
    { id: 'velocity', label: 'Velocity (proxy)', modded: false },
];
const isModdedServerCore = (core) => exports.SERVER_CORES.some((c) => c.id === core && c.modded);
exports.isModdedServerCore = isModdedServerCore;
/**
 * Microsoft (online-mode) UUIDs are random v4; offline-mode names get a v3 UUID from
 * `OfflinePlayer:<name>`. Used to decide whether mc-heads / skin services will return a real skin.
 */
function isLicensedUuid(uuid) {
    if (!uuid)
        return false;
    const u = uuid.replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(u))
        return false;
    return u[12] === '4';
}
/** Prefer the real skin for licensed accounts (UUID), otherwise fall back to the name / Steve. */
function mcHeadUrl(name, uuid, size = 64) {
    if (uuid && isLicensedUuid(uuid)) {
        return `https://mc-heads.net/avatar/${uuid.replace(/-/g, '')}/${size}`;
    }
    const n = (name || 'MHF_Steve').trim() || 'MHF_Steve';
    return `https://mc-heads.net/avatar/${encodeURIComponent(n)}/${size}`;
}
//# sourceMappingURL=types.js.map