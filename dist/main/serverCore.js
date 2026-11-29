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
exports.SERVER_CORE_LABELS = void 0;
exports.prepareServerJar = prepareServerJar;
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_util_1 = require("node:util");
const download_1 = require("./download");
const errors_1 = require("./errors");
const forgeInstall_1 = require("./forgeInstall");
const installer_1 = require("./installer");
const net_1 = require("./net");
const versions_1 = require("./versions");
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
/** Loads (or downloads) the resolved version JSON; server cores need its Java version. */
async function ensureVersion(d, version) {
    try {
        return await (0, installer_1.loadResolvedVersion)(d.dirs, version);
    }
    catch {
        const entry = await d.catalog.find(version);
        const vp = (0, versions_1.versionPaths)(d.dirs.versions, entry.id);
        d.report(`Сервер: описание Minecraft ${version}…`, null);
        await (0, download_1.downloadFile)({
            url: entry.url,
            dest: vp.json,
            sha1: entry.sha1,
            purpose: `Сервер: описание Minecraft ${version}`,
        }, { signal: d.signal });
        return (0, installer_1.loadResolvedVersion)(d.dirs, entry.id);
    }
}
function pickLoader(list, label) {
    const chosen = list.find((v) => v.recommended) ?? list.find((v) => v.stable) ?? list[0];
    if (!chosen)
        throw new errors_1.AppError('SERVER_NO_JAR', `${label} не публикует ядро для этой версии Minecraft`);
    return chosen.version;
}
/** Downloads a jar into the shared version cache with a progress callback. */
async function downloadJar(d, spec) {
    d.report(spec.label, null);
    let done = 0;
    await (0, download_1.downloadFile)({
        url: spec.url,
        dest: spec.dest,
        sha256: spec.sha256,
        size: spec.size,
        purpose: spec.purpose,
    }, {
        signal: d.signal,
        onBytes: (n) => {
            done += n;
            d.report(spec.label, spec.size ? Math.min(1, done / spec.size) : null);
        },
    });
}
/** fill.papermc.io is the API the official download page uses; api.papermc.io/v2 is sunset. */
async function fillJar(project, version, javaMajor, d) {
    const base = `https://fill.papermc.io/v3/projects/${project}`;
    const versions = await (0, net_1.netJson)(`${base}/versions`, {
        purpose: `Сервер: версии ${project}`, signal: d.signal,
    });
    const available = versions.versions ?? [];
    // Velocity has its own version line (4.x), unrelated to the Minecraft version of the instance.
    const selected = project === 'velocity'
        ? available[available.length - 1]
        : available.find((v) => v === version) ?? available.find((v) => v.startsWith(`${version}.`));
    if (!selected)
        throw new errors_1.AppError('SERVER_NO_JAR', `${project} не публикует ядро для Minecraft ${version}`);
    d.report(`Сервер: поиск сборки ${project}…`, null);
    const api = await (0, net_1.netJson)(`${base}/versions/${encodeURIComponent(selected)}/builds/latest`, {
        purpose: `Сервер: последняя сборка ${project} для ${selected}`, signal: d.signal,
    });
    const artifact = api.downloads?.['server:default'];
    if (!artifact?.url)
        throw new errors_1.AppError('SERVER_NO_JAR', `${project} не публикует ядро для ${selected}`);
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, `${project}-${selected}-${api.id}.jar`);
    await downloadJar(d, {
        url: artifact.url,
        dest: jar,
        sha256: artifact.checksums?.sha256,
        size: artifact.size,
        purpose: `Сервер: ядро ${project} ${selected}`,
        label: `Сервер: скачивание ${project}…`,
    });
    return { jar, label: `${project} #${api.id}`, javaMajor };
}
async function leafJar(version, javaMajor, d) {
    d.report('Сервер: поиск сборки Leaf…', null);
    const api = await (0, net_1.netJson)(`https://dl.leafmc.one/v3/projects/leaf/versions/${encodeURIComponent(version)}/builds/latest`, { purpose: `Сервер: последняя сборка Leaf для ${version}`, signal: d.signal });
    const build = api.id ?? api.build;
    if (build === undefined)
        throw new errors_1.AppError('SERVER_NO_JAR', `Leaf не публикует ядро для Minecraft ${version}`);
    const artifact = api.downloads?.['server:default'] ?? {
        url: `https://dl-data.leafmc.one/leaf/${encodeURIComponent(version)}/${build}/leaf-${encodeURIComponent(version)}-${build}.jar`,
    };
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, `leaf-${version}-${build}.jar`);
    await downloadJar(d, {
        url: artifact.url,
        dest: jar,
        sha256: artifact.checksums?.sha256,
        size: artifact.size,
        purpose: `Сервер: ядро Leaf ${version}`,
        label: 'Сервер: скачивание Leaf…',
    });
    return { jar, label: `leaf #${build}`, javaMajor };
}
async function mohistJar(version, javaMajor, d) {
    d.report('Сервер: поиск сборки Mohist…', null);
    const api = await (0, net_1.netJson)(`https://api.mohistmc.com/project/mohist/${encodeURIComponent(version)}/builds/latest`, { purpose: `Сервер: последняя сборка Mohist для ${version}`, signal: d.signal });
    if (!api.id)
        throw new errors_1.AppError('SERVER_NO_JAR', `Mohist не публикует ядро для Minecraft ${version}`);
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, `mohist-${version}-${api.id}.jar`);
    await downloadJar(d, {
        url: `https://api.mohistmc.com/project/mohist/${encodeURIComponent(version)}/builds/${api.id}/download`,
        dest: jar,
        sha256: api.file_sha256,
        purpose: `Сервер: ядро Mohist ${version}`,
        label: 'Сервер: скачивание Mohist…',
    });
    return { jar, label: `mohist #${api.id}`, javaMajor };
}
async function magmaJar(javaMajor, d) {
    d.report('Сервер: поиск сборки Magma…', null);
    const api = await (0, net_1.netJson)('https://magmafoundation.org/api/versions/latest?limit=1', {
        purpose: 'Сервер: последняя сборка Magma', signal: d.signal,
    });
    if (!api.launcherUrl)
        throw new errors_1.AppError('SERVER_NO_JAR', 'Magma не предоставил ссылку на ядро');
    const jar = path.join(d.dirs.versions, 'magma', `magma-${api.version}-launcher.jar`);
    await downloadJar(d, {
        url: api.launcherUrl,
        dest: jar,
        purpose: `Сервер: ядро Magma ${api.version}`,
        label: 'Сервер: скачивание Magma…',
    });
    return { jar, label: `magma ${api.version}`, javaMajor };
}
/** Spigot is compiled locally by BuildTools (there is no official downloadable jar). */
async function spigotJar(version, javaMajor, d) {
    const dir = path.join(d.dirs.versions, 'spigot');
    const tool = path.join(dir, 'BuildTools.jar');
    const java = await d.java(javaMajor);
    await downloadJar(d, {
        url: 'https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar',
        dest: tool,
        purpose: 'Сервер: BuildTools для Spigot',
        label: 'Сервер: скачивание BuildTools…',
    });
    d.report(`Сервер: сборка Spigot ${version} (это может занять несколько минут)…`, null);
    try {
        await run(java, ['-jar', tool, '--rev', version], {
            cwd: dir, timeout: 20 * 60_000, maxBuffer: 20 * 1024 * 1024, signal: d.signal,
        });
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new errors_1.AppError('SERVER_BUILD_FAILED', `BuildTools не смог собрать Spigot (нужен Git и Java ${javaMajor}): ${msg}`);
    }
    const built = path.join(dir, `spigot-${version}.jar`);
    if (!(await fs.stat(built).catch(() => null))?.isFile()) {
        throw new errors_1.AppError('SERVER_NO_JAR', `BuildTools не создал spigot-${version}.jar`);
    }
    d.report('Сервер: Spigot собран', 1);
    return { jar: built, label: `spigot ${version}`, javaMajor };
}
/** Forge/NeoForge/Quilt installers generate a server bundle in the server directory. */
async function installedServer(artifact, javaMajor, d, args) {
    const java = await d.java(javaMajor);
    d.report(`Сервер: установка ${artifact.label}…`, null);
    try {
        await run(java, ['-jar', artifact.installer, ...args], {
            cwd: d.serverDir, timeout: 15 * 60_000, maxBuffer: 20 * 1024 * 1024, signal: d.signal,
        });
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new errors_1.AppError('SERVER_BUILD_FAILED', `Установщик ${artifact.label} не смог подготовить сервер: ${msg}`);
    }
    const generated = path.join(d.serverDir, artifact.argsFile);
    if (!(await fs.stat(generated).catch(() => null))?.isFile()) {
        throw new errors_1.AppError('SERVER_NO_JAR', `${artifact.label} не создал файл запуска ${artifact.argsFile}`);
    }
    d.report(`Сервер: ${artifact.label} установлен`, 1);
    return {
        jar: generated,
        label: artifact.label,
        javaMajor,
        launch: { argsFile: artifact.argsFile.split(path.sep).join('/') },
    };
}
async function fabricJar(version, javaMajor, d) {
    const loader = pickLoader(await (0, versions_1.fabricLoaders)(version), 'Fabric');
    const installers = await (0, net_1.netJson)('https://meta.fabricmc.net/v2/versions/installer', { purpose: 'Сервер: версии установщика Fabric', signal: d.signal });
    const installer = installers.find((v) => v.stable)?.version ?? installers[0]?.version;
    if (!installer)
        throw new errors_1.AppError('SERVER_NO_JAR', 'Не найден установщик Fabric');
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, `fabric-${version}-${loader}.jar`);
    await downloadJar(d, {
        url: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(version)}/${encodeURIComponent(loader)}/${encodeURIComponent(installer)}/server/jar`,
        dest: jar,
        purpose: `Сервер: ядро Fabric ${version}`,
        label: 'Сервер: скачивание Fabric…',
    });
    return { jar, label: `fabric ${loader}`, javaMajor };
}
async function forgeLikeJar(core, version, javaMajor, d) {
    const list = core === 'forge' ? await (0, versions_1.forgeLoaders)(version) : await (0, versions_1.neoforgeLoaders)(version);
    const loader = pickLoader(list, core === 'forge' ? 'Forge' : 'NeoForge');
    const installer = (0, forgeInstall_1.installerUrl)(core, version, loader);
    const installerFile = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, path.basename(new URL(installer).pathname));
    await downloadJar(d, {
        url: installer,
        dest: installerFile,
        purpose: `Сервер: установщик ${core} ${version}`,
        label: `Сервер: скачивание ${core}…`,
    });
    const full = core === 'forge' ? `${version}-${loader}` : loader;
    const coord = core === 'forge' ? `net/minecraftforge/forge/${full}` : `net/neoforged/neoforge/${full}`;
    const argsFile = `libraries/${coord}/${process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt'}`;
    return installedServer({ installer: installerFile, argsFile, label: core === 'forge' ? `forge ${full}` : `neoforge ${full}` }, javaMajor, d, ['--installServer']);
}
async function quiltJar(version, javaMajor, d) {
    const installerFile = path.join(d.dirs.versions, 'quilt', 'quilt-installer.jar');
    await downloadJar(d, {
        url: 'https://quiltmc.org/api/v1/download-latest-installer/java-universal',
        dest: installerFile,
        purpose: 'Сервер: установщик Quilt',
        label: 'Сервер: скачивание Quilt…',
    });
    const generated = await installedServer({ installer: installerFile, argsFile: 'quilt-server-launch.jar', label: `quilt ${version}` }, javaMajor, d, ['install', 'server', version, '--download-server']);
    // Quilt produces a runnable bootstrap jar, not an @args file.
    return { jar: generated.jar, label: generated.label, javaMajor };
}
const vanillaJar = async (json, version, javaMajor, d) => {
    const artifact = json.downloads?.server;
    if (!artifact?.url) {
        throw new errors_1.AppError('SERVER_NO_JAR', `У Minecraft ${version} нет серверного ядра в описании версии`);
    }
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, 'server.jar');
    d.report('Сервер: скачивание vanilla-ядра…', null);
    let done = 0;
    await (0, download_1.downloadFile)({
        url: artifact.url, dest: jar, sha1: artifact.sha1, size: artifact.size,
        purpose: `Сервер: ядро Minecraft ${version}`,
    }, {
        signal: d.signal,
        onBytes: (n) => {
            done += n;
            d.report('Сервер: скачивание vanilla-ядра…', artifact.size ? Math.min(1, done / artifact.size) : null);
        },
    });
    return { jar, label: 'vanilla', javaMajor };
};
const purpurJar = async (version, javaMajor, d) => {
    d.report('Сервер: поиск сборки Purpur…', null);
    const api = await (0, net_1.netJson)(`https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/latest`, { purpose: `Сервер: последняя сборка Purpur для ${version}`, signal: d.signal });
    if (!api.build)
        throw new errors_1.AppError('SERVER_NO_JAR', `Purpur не публикует ядро для Minecraft ${version}`);
    const build = String(api.build);
    const jar = path.join((0, versions_1.versionPaths)(d.dirs.versions, version).dir, `purpur-${version}-${build}.jar`);
    await downloadJar(d, {
        url: `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/${encodeURIComponent(build)}/download`,
        dest: jar,
        purpose: `Сервер: ядро Purpur ${version}`,
        label: 'Сервер: скачивание Purpur…',
    });
    return { jar, label: `purpur #${build}`, javaMajor };
};
/** Resolves and downloads the requested server core. Jars are shared between servers in the version cache. */
async function prepareServerJar(core, version, d) {
    const json = await ensureVersion(d, version);
    const javaMajor = json.javaVersion?.majorVersion ?? 8;
    await fs.mkdir(d.serverDir, { recursive: true });
    switch (core) {
        case 'vanilla': return vanillaJar(json, version, javaMajor, d);
        case 'paper': return fillJar('paper', version, javaMajor, d);
        case 'folia': return fillJar('folia', version, javaMajor, d);
        case 'waterfall': return fillJar('waterfall', version, javaMajor, d);
        case 'velocity': return fillJar('velocity', version, javaMajor, d);
        case 'purpur': return purpurJar(version, javaMajor, d);
        case 'leaf': return leafJar(version, javaMajor, d);
        case 'mohist': return mohistJar(version, javaMajor, d);
        case 'magma': return magmaJar(javaMajor, d);
        case 'spigot': return spigotJar(version, javaMajor, d);
        case 'fabric': return fabricJar(version, javaMajor, d);
        case 'forge': return forgeLikeJar('forge', version, javaMajor, d);
        case 'neoforge': return forgeLikeJar('neoforge', version, javaMajor, d);
        case 'quilt': return quiltJar(version, javaMajor, d);
    }
}
exports.SERVER_CORE_LABELS = {
    vanilla: 'Vanilla',
    paper: 'Paper',
    folia: 'Folia',
    purpur: 'Purpur',
    leaf: 'Leaf',
    fabric: 'Fabric',
    forge: 'Forge',
    neoforge: 'NeoForge',
    quilt: 'Quilt',
    mohist: 'Mohist',
    magma: 'Magma',
    spigot: 'Spigot (BuildTools)',
    waterfall: 'Waterfall (proxy)',
    velocity: 'Velocity (proxy)',
};
//# sourceMappingURL=serverCore.js.map