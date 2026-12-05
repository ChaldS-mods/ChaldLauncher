"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BUILTIN_MODS = void 0;
exports.compareVersions = compareVersions;
exports.builtinModsFor = builtinModsFor;
exports.BUILTIN_MODS = [
    {
        id: 'chaldhud',
        file: 'chaldhud-1.3.1.jar',
        mcVersion: '1.21.1',
        loader: 'neoforge',
        minLoaderVersion: '21.1.233',
        url: 'https://github.com/ChaldS-mods/ChaldLauncher/releases/download/v1.1.3/chaldhud-1.3.1.jar',
        sha1: 'ea2520fb6e5d2b041ce42affc197134a73c1ee17',
        sha256: '0ca47be51a3ffc2da2821034e0c93bd1ecbdb6a9b6440a7bcd4369e6aed05667',
        size: 108642,
    },
];
function numeric(part) {
    return /^\d+$/.test(part) ? Number(part) : null;
}
/** Same segment-wise order as the Rust installer uses for loader versions. */
function compareVersions(a, b) {
    const parts = (value) => value.split(/[.-]/);
    const left = parts(a);
    const right = parts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
        const x = left[i];
        const y = right[i];
        if (x === undefined)
            return y !== undefined && numeric(y) !== null ? -1 : 1;
        if (y === undefined)
            return numeric(x) !== null ? 1 : -1;
        const nx = numeric(x);
        const ny = numeric(y);
        if (nx !== null && ny !== null && nx !== ny)
            return nx > ny ? 1 : -1;
        if (nx !== null && ny === null)
            return 1;
        if (nx === null && ny !== null)
            return -1;
        if (x !== y)
            return x > y ? 1 : -1;
    }
    return 0;
}
function builtinModsFor(mcVersion, loaderType, loaderVersion) {
    return exports.BUILTIN_MODS.filter((mod) => mod.mcVersion === mcVersion &&
        mod.loader === loaderType &&
        compareVersions(loaderVersion ?? '', mod.minLoaderVersion) >= 0);
}
//# sourceMappingURL=builtinMods.js.map