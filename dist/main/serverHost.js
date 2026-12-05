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
exports.ServerHostService = exports.propertiesWith = void 0;
exports.syncInstanceContent = syncInstanceContent;
exports.syncInstanceContentDetailed = syncInstanceContentDetailed;
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs/promises"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const errors_1 = require("./errors");
const paths_1 = require("./paths");
const storage_1 = require("./storage");
const serverCore_1 = require("./serverCore");
const serverStats_1 = require("./serverStats");
const serverConfig_1 = require("./serverConfig");
const serverSync_1 = require("../shared/serverSync");
var properties_1 = require("../shared/properties");
Object.defineProperty(exports, "propertiesWith", { enumerable: true, get: function () { return properties_1.propertiesWith; } });
const properties_2 = require("../shared/properties");
const MAX_LOG_LINES = 5000;
const STATE_FILE = 'chald-server.json';
/**
 * Process keys are namespaced: a persistent server may have the same id as an instance,
 * and the legacy ad-hoc flow is still keyed by instance id.
 */
function keyFor(serverId, instanceId) {
    return serverId ? `server:${serverId}` : `instance:${instanceId}`;
}
const INSTANCE_SYNC_SKIP = new Set([
    'saves', 'logs', 'crash-reports', 'versions', 'assets', 'libraries', 'native',
    'server.properties', 'eula.txt', 'user_jvm_args.txt', STATE_FILE,
    serverSync_1.SYNC_MANIFEST,
]);
async function collectSource(gameDir, result, prefix = '', out = []) {
    const dir = prefix ? (0, paths_1.resolveInside)(gameDir, ...prefix.split('/')) : gameDir;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const top = rel.split('/')[0];
        if (!prefix && INSTANCE_SYNC_SKIP.has(entry.name))
            continue;
        if (!prefix && entry.isFile() && entry.name.toLowerCase().endsWith('.jar'))
            continue;
        if (top === 'mods' && (0, serverSync_1.isClientOnlyMod)(entry.name)) {
            result.skippedMods.push(entry.name);
            continue;
        }
        const abs = (0, paths_1.resolveInside)(dir, entry.name);
        if (entry.isSymbolicLink()) {
            const target = await fs.readlink(abs).catch(() => '');
            if (!target)
                continue;
            const resolved = process.platform === 'win32' ? path.resolve(path.dirname(abs), target) : target;
            let isDir = false;
            if (process.platform !== 'win32')
                isDir = (await fs.stat(abs).catch(() => null))?.isDirectory() ?? false;
            out.push({ rel, abs, size: 0, mtime: 0, target: resolved, isDir });
            continue;
        }
        if (entry.isDirectory()) {
            await collectSource(gameDir, result, rel, out);
            continue;
        }
        if (!entry.isFile())
            continue;
        const stat = await fs.stat(abs, { bigint: true }).catch(() => null);
        if (!stat)
            continue;
        out.push({ rel, abs, size: Number(stat.size), mtime: Number(stat.mtimeMs), mtimeNs: stat.mtimeNs.toString(), isDir: false });
    }
    return out;
}
/** An old symlink in a parent folder would make us write into the wrong place. */
async function clearLinkAncestors(server, dst, files) {
    let current = path.dirname(dst);
    while (current !== server && current.startsWith(server + path.sep)) {
        const stat = await fs.lstat(current).catch(() => null);
        if (stat?.isSymbolicLink()) {
            await fs.unlink(current);
            const rel = path.relative(server, current).split(path.sep).join('/');
            for (const key of Object.keys(files))
                if (key.startsWith(`${rel}/`))
                    delete files[key];
            return;
        }
        current = path.dirname(current);
    }
}
/** Prefer nanosecond stamps: a quick edit right after a copy can share the same millisecond. */
function sameStamp(a, b, fallbackA, fallbackB) {
    if (a !== undefined && b !== undefined) {
        try {
            return BigInt(a) === BigInt(b);
        }
        catch { /* malformed old manifest: fall back */ }
    }
    return fallbackA === fallbackB;
}
const sameDst = (entry, stat) => {
    if (!entry || !stat)
        return false;
    if (entry.target !== undefined)
        return stat.isSymbolicLink();
    if (!stat.isFile())
        return false;
    return entry.dstSize === Number(stat.size)
        && sameStamp(entry.dstMtimeNs, stat.mtimeNs.toString(), entry.dstMtime, Number(stat.mtimeMs));
};
/**
 * Incrementally mirrors the source instance into the server directory: only new or changed
 * files are copied, and files edited on the server are kept. A manifest in the server folder
 * records both the source stamp and the stamp of the copy, so subsequent launches do not copy
 * anything. Client-only mods are skipped and removed from old server folders.
 * Returns the top-level names that were touched, for logging.
 */
async function syncInstanceContent(gameDir, server, force = false) {
    return (await syncInstanceContentDetailed(gameDir, server, force)).touched;
}
async function syncInstanceContentDetailed(gameDir, server, force = false) {
    await fs.mkdir(server, { recursive: true });
    const result = (0, serverSync_1.emptySyncResult)();
    const manifestPath = path.join(server, serverSync_1.SYNC_MANIFEST);
    const saved = await (0, storage_1.readJson)(manifestPath);
    const manifest = saved?.version === 1 && saved.files && typeof saved.files === 'object'
        ? saved
        : { version: 1, files: {} };
    const files = manifest.files;
    const touched = new Set();
    const source = await collectSource(gameDir, result);
    const present = new Set();
    for (const item of source) {
        present.add(item.rel);
        const top = item.rel.split('/')[0];
        const dst = (0, paths_1.resolveInside)(server, ...item.rel.split('/'));
        const old = files[item.rel];
        const current = await fs.lstat(dst, { bigint: true }).catch(() => null);
        const sourceSame = old !== undefined
            && old.size === item.size
            && sameStamp(old.mtimeNs, item.mtimeNs, old.mtime, item.mtime)
            && old.target === item.target;
        const unchanged = sourceSame && sameDst(old, current);
        // An unchanged copy never needs to be written, even when the user asked to force-sync.
        if (unchanged)
            continue;
        // The server file was edited (or the user put their own file there): keep it and remember
        // the new source stamp so that a future instance change still brings the update in.
        if (sourceSame && current?.isFile() && !force) {
            result.preserved++;
            continue;
        }
        await clearLinkAncestors(server, dst, files);
        await fs.mkdir(path.dirname(dst), { recursive: true });
        if (current?.isSymbolicLink())
            await fs.unlink(dst);
        else if (current)
            await fs.rm(dst, { recursive: true, force: true });
        if (item.target !== undefined) {
            await fs.symlink(item.target, dst, process.platform === 'win32' ? (item.isDir ? 'junction' : 'file') : (item.isDir ? 'dir' : 'file'));
            files[item.rel] = { size: 0, mtime: 0, target: item.target, dstSize: 0, dstMtime: 0 };
        }
        else {
            await fs.copyFile(item.abs, dst);
            const copied = await fs.stat(dst, { bigint: true });
            files[item.rel] = {
                size: item.size, mtime: item.mtime,
                ...(item.mtimeNs ? { mtimeNs: item.mtimeNs } : {}),
                dstSize: Number(copied.size), dstMtime: Number(copied.mtimeMs), dstMtimeNs: copied.mtimeNs.toString(),
            };
        }
        touched.add(top);
        if (old)
            result.updated++;
        else
            result.copied++;
    }
    for (const [rel, old] of Object.entries(files)) {
        if (present.has(rel))
            continue;
        const dst = (0, paths_1.resolveInside)(server, ...rel.split('/'));
        const current = await fs.lstat(dst, { bigint: true }).catch(() => null);
        if (!current) {
            delete files[rel];
            continue;
        }
        if (!force && !sameDst(old, current)) {
            result.preserved++;
            continue;
        }
        await fs.rm(dst, { recursive: true, force: true });
        delete files[rel];
        result.removed++;
        touched.add(rel.split('/')[0]);
    }
    // Old server folders may already contain client-only jars copied before this filter existed.
    const modsDir = (0, paths_1.resolveInside)(server, 'mods');
    const mods = await fs.readdir(modsDir, { withFileTypes: true }).catch(() => []);
    for (const mod of mods) {
        if (!(0, serverSync_1.isClientOnlyMod)(mod.name))
            continue;
        await fs.rm((0, paths_1.resolveInside)(modsDir, mod.name), { recursive: true, force: true });
        if (!result.skippedMods.includes(mod.name))
            result.skippedMods.push(mod.name);
        touched.add('mods');
    }
    await (0, storage_1.writeJsonAtomic)(manifestPath, manifest);
    return { touched: [...touched], result };
}
/**
 * Hosts a world from an instance's `saves`. Persistent servers can use the very same
 * world folder (symlink/junction) so the world can be played solo and then hosted;
 * online-mode is always disabled so no Microsoft account is needed to join.
 */
class ServerHostService {
    d;
    procs = new Map();
    aborts = new Map();
    logs = new Map();
    exits = new Map();
    tags = new Map();
    sampler = new serverStats_1.ProcessSampler();
    stats = new Map();
    startedAt = new Map();
    timers = new Map();
    runtimeConfigs = new Map();
    limitStopped = new Set();
    constructor(d) {
        this.d = d;
    }
    // ---- legacy ad-hoc API (kept for InstanceMenu) -------------------------------------------------
    logsOf(instanceId) {
        return this.logs.get(keyFor(undefined, instanceId)) ?? [];
    }
    stop(instanceId) {
        this.stopKey(keyFor(undefined, instanceId));
    }
    async status(instanceId) {
        return this.readStatus(keyFor(undefined, instanceId), instanceId);
    }
    async host(instanceId, worldRaw, portRaw = 25565) {
        const config = {
            id: `adhoc-${instanceId}`,
            name: worldRaw,
            instanceId,
            world: worldRaw,
            core: 'vanilla',
            port: Number(portRaw),
            sharedWorld: false,
            cpuLimit: null,
            memoryLimitMb: null,
            diskLimitGb: null,
            createdAt: '',
        };
        return this.start(config, keyFor(undefined, instanceId));
    }
    // ---- persistent servers ------------------------------------------------------------------------
    list() {
        return this.d.store.list();
    }
    async create(input) {
        const world = (0, paths_1.safeFileName)(input.world.trim());
        const { saves } = await this.pathsFor(input.instanceId);
        if (!(await fs.stat((0, paths_1.resolveInside)(saves, world)).catch(() => null))?.isDirectory()) {
            throw new errors_1.AppError('SERVER_WORLD', `Мир «${world}» не найден в saves этого инстанса`);
        }
        const version = input.version?.trim() || await this.versionFor(input.instanceId);
        return this.d.store.create({ ...input, world, version });
    }
    /** Live edit from the control panel. Port changes take effect on the next start. */
    async update(input) {
        const next = await this.d.store.update(input);
        const key = keyFor(next.id, next.instanceId);
        if (this.runtimeConfigs.has(key)) {
            this.runtimeConfigs.set(key, next);
            if (input.port !== undefined)
                this.pushLog(key, '[server] порт изменится после перезапуска');
        }
        return next;
    }
    async remove(id) {
        this.stopKey(keyFor(id, ''));
        this.stats.delete(keyFor(id, ''));
        this.runtimeConfigs.delete(keyFor(id, ''));
        await this.d.store.remove(id);
    }
    logsOfServer(id) {
        return this.logs.get(keyFor(id, '')) ?? [];
    }
    async statusServer(id) {
        const config = await this.d.store.list().then((all) => all.find((v) => v.id === id) ?? null);
        if (!config)
            return null;
        return this.readStatus(keyFor(id, config.instanceId), config.instanceId, config);
    }
    hostServer(id) {
        return this.d.store.get(id).then((config) => this.start(config, keyFor(id, config.instanceId)));
    }
    stopServer(id) {
        const key = keyFor(id, '');
        this.limitStopped.delete(key);
        this.stopKey(key);
    }
    async statsOfServer(id) {
        const config = await this.d.store.get(id);
        return this.stats.get(keyFor(id, config.instanceId)) ?? null;
    }
    commandServer(input) {
        const key = keyFor(input.id, '');
        const child = this.procs.get(key);
        if (!child?.stdin?.writable) {
            throw new errors_1.AppError('SERVER_NOT_RUNNING', 'Сервер не запущен — команда не отправлена');
        }
        const command = input.command.replace(/[\r\n]+/g, ' ').trim();
        if (!command)
            return;
        child.stdin.write(`${command}\n`);
        this.pushLog(key, `> ${command}`);
    }
    // ---- resource monitoring ------------------------------------------------------------------------
    async sample(config, key, pid) {
        if (!this.procs.has(key))
            return;
        const { cpuPercent, memoryMb } = await this.sampler.sample(pid);
        if (!this.procs.has(key))
            return;
        const diskBytes = await (0, serverStats_1.directorySize)(await this.serverDir(config, config.instanceId));
        if (!this.procs.has(key))
            return;
        const current = this.runtimeConfigs.get(key) ?? config;
        const round = (value) => Math.round(value * 10) / 10;
        const stats = {
            serverId: current.id,
            cpuPercent: round(cpuPercent),
            memoryMb: round(memoryMb),
            diskBytes,
            uptimeSec: Math.max(0, Math.floor((Date.now() - (this.startedAt.get(key) ?? Date.now())) / 1000)),
            cpuLimit: current.cpuLimit,
            memoryLimitMb: current.memoryLimitMb,
            diskLimitBytes: current.diskLimitGb === null ? null : current.diskLimitGb * 1024 ** 3,
            ...(this.limitStopped.has(key) ? { limitStopped: true } : {}),
        };
        this.stats.set(key, stats);
        this.d.emit('server:stats', stats);
        if (current.diskLimitGb !== null && stats.diskLimitBytes !== null && diskBytes > stats.diskLimitBytes) {
            const used = (diskBytes / 1024 ** 3).toFixed(1);
            this.limitStopped.add(key);
            this.pushLog(key, `[server] диск превысил лимит ${current.diskLimitGb} GiB (занято ${used} GiB) — сервер остановлен`);
            this.stopKey(key);
        }
    }
    // ---- shared implementation ---------------------------------------------------------------------
    async pathsFor(instanceId) {
        const gameDir = await this.d.instances.gameDir(instanceId);
        const instanceDir = path.dirname(gameDir);
        return { gameDir, saves: path.join(gameDir, 'saves'), server: path.join(instanceDir, 'server') };
    }
    async serverDir(config, instanceId) {
        return config.createdAt ? this.d.store.dirFor(config.id) : (await this.pathsFor(instanceId)).server;
    }
    async versionFor(instanceId) {
        const meta = await this.d.instances.readMeta(instanceId);
        const version = meta.mcVersion || meta.versionId;
        if (!version)
            throw new errors_1.AppError('SERVER_VERSION', 'Неизвестна версия Minecraft инстанса');
        return version;
    }
    stopKey(key) {
        const timer = this.timers.get(key);
        if (timer)
            clearInterval(timer);
        this.timers.delete(key);
        const child = this.procs.get(key);
        if (child) {
            child.stdin?.end();
            child.kill();
            this.sampler.forget(child.pid);
        }
        this.aborts.get(key)?.abort();
        this.aborts.delete(key);
    }
    async readStatus(key, instanceId, config) {
        const dir = config ? await this.serverDir(config, instanceId) : (await this.pathsFor(instanceId)).server;
        const saved = await (0, storage_1.readJson)(path.join(dir, STATE_FILE));
        const version = config?.version || saved?.version || await this.versionFor(instanceId).catch(() => '');
        const base = saved && (!config || saved.instanceId === instanceId)
            ? saved
            : {
                instanceId,
                world: config?.world ?? '',
                version,
                port: config?.port ?? 25565,
                path: dir,
            };
        return {
            ...base,
            ...(config?.createdAt ? {
                serverId: config.id,
                name: config.name,
                core: config.core,
                sharedWorld: config.sharedWorld,
                createdAt: config.createdAt,
                port: config.port,
                world: config.world,
                path: dir,
            } : {}),
            version,
            running: this.procs.has(key),
            exitCode: this.exits.get(key) ?? null,
        };
    }
    pushLog(key, line) {
        const next = [...(this.logs.get(key) ?? []), line].slice(-MAX_LOG_LINES);
        this.logs.set(key, next);
        const tag = this.tags.get(key);
        this.d.emit('server:log', {
            instanceId: tag?.instanceId ?? '',
            ...(tag?.serverId ? { serverId: tag.serverId } : {}),
            line,
        });
    }
    progress(key, label, fraction, status = 'running') {
        const tag = this.tags.get(key);
        const instanceId = tag?.instanceId ?? '';
        this.d.emit('op:progress', {
            opId: `server:${key}`,
            kind: 'server',
            instanceId,
            label,
            fraction,
            status,
            message: null,
        });
    }
    emitStatus(key, status, exitCode) {
        const tag = this.tags.get(key);
        this.d.emit('server:status', {
            instanceId: tag?.instanceId ?? '',
            ...(tag?.serverId ? { serverId: tag.serverId } : {}),
            status,
            exitCode,
        });
    }
    /** Creates a junction (Windows) or directory symlink (POSIX) to the single-player world. */
    async linkWorld(src, dst) {
        await fs.mkdir(path.dirname(dst), { recursive: true });
        const existing = await fs.lstat(dst).catch(() => null);
        if (existing) {
            if (existing.isSymbolicLink())
                await fs.unlink(dst);
            else
                throw new errors_1.AppError('SERVER_WORLD_CONFLICT', `В папке сервера уже есть обычная папка «${path.basename(dst)}». Удали её вручную, чтобы подключить общий мир.`);
        }
        await fs.symlink(src, dst, process.platform === 'win32' ? 'junction' : 'dir');
    }
    async syncInstanceFiles(gameDir, server, key) {
        const { touched, result } = await syncInstanceContentDetailed(gameDir, server);
        if (touched.length)
            this.pushLog(key, `[server] синхронизация инстанса: ${touched.join(', ')}`);
        if (result.preserved)
            this.pushLog(key, `[server] локальные правки сохранены: ${result.preserved} файл(ов)`);
        if (result.skippedMods.length) {
            this.pushLog(key, `[server] клиентские моды не запускаются на сервере и удалены: ${result.skippedMods.join(', ')}`);
        }
    }
    /** Folder with this server's jar, configs and world link. */
    async folderOf(id) {
        const config = await this.d.store.get(id);
        return this.serverDir(config, config.instanceId);
    }
    configFiles(id) {
        return this.folderOf(id).then((dir) => (0, serverConfig_1.listConfigFiles)(dir));
    }
    readConfig(id, name) {
        return this.folderOf(id).then((dir) => (0, serverConfig_1.readConfigFile)(dir, name));
    }
    writeConfig(id, name, content) {
        return this.folderOf(id).then((dir) => (0, serverConfig_1.writeConfigFile)(dir, name, content));
    }
    applyPreset(id, preset) {
        return this.folderOf(id).then((dir) => (0, serverConfig_1.applyConfigPreset)(dir, preset));
    }
    /** Explicit sync requested from the control panel; never copies while nothing changed. */
    async syncServer(id, force = false) {
        const config = await this.d.store.get(id);
        const { gameDir } = await this.pathsFor(config.instanceId);
        const server = await this.serverDir(config, config.instanceId);
        const { touched, result } = await syncInstanceContentDetailed(gameDir, server, force);
        const key = keyFor(id, config.instanceId);
        if (touched.length)
            this.pushLog(key, `[server] синхронизация: ${touched.join(', ')}`);
        if (result.skippedMods.length) {
            this.pushLog(key, `[server] клиентские моды пропущены: ${result.skippedMods.join(', ')}`);
        }
        return result;
    }
    async start(config, key) {
        if (this.procs.has(key))
            throw new errors_1.AppError('SERVER_RUNNING', 'Сервер уже запущен. Сначала останови его.');
        const port = Number(config.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            throw new errors_1.AppError('SERVER_PORT', 'Порт должен быть числом от 1 до 65535');
        }
        const world = (0, paths_1.safeFileName)(config.world);
        const { gameDir, saves } = await this.pathsFor(config.instanceId);
        const src = (0, paths_1.resolveInside)(saves, world);
        if (!(await fs.stat(src).catch(() => null))?.isDirectory()) {
            throw new errors_1.AppError('SERVER_WORLD', `Мир «${world}» не найден в saves этого инстанса`);
        }
        const version = config.version?.trim() || await this.versionFor(config.instanceId);
        const settings = await this.d.getSettings();
        const ac = new AbortController();
        this.aborts.set(key, ac);
        this.tags.set(key, { instanceId: config.instanceId, ...(config.createdAt ? { serverId: config.id } : {}) });
        const report = (label, fraction) => this.progress(key, label, fraction);
        try {
            const server = await this.serverDir(config, config.instanceId);
            await fs.mkdir(server, { recursive: true });
            report('Сервер: синхронизация содержимого инстанса…', null);
            await this.syncInstanceFiles(gameDir, server, key);
            const jarSpec = await (0, serverCore_1.prepareServerJar)(config.core ?? 'vanilla', version, {
                dirs: this.d.dirs,
                catalog: this.d.catalog,
                report,
                signal: ac.signal,
                serverDir: server,
                java: (major) => this.d.ensureJava(settings.javaPath, major, report, ac.signal),
            });
            report('Сервер: подготовка мира…', null);
            const dst = (0, paths_1.resolveInside)(server, world);
            if (config.sharedWorld) {
                await this.linkWorld(src, dst);
            }
            else if (!(await fs.stat(dst).catch(() => null))?.isDirectory()) {
                await fs.cp(src, dst, { recursive: true, errorOnExist: true });
            }
            else {
                this.pushLog(key, `[server] использую уже скопированный мир «${world}»`);
            }
            const props = await fs.readFile(path.join(server, 'server.properties'), 'utf8').catch(() => '');
            await fs.writeFile(path.join(server, 'server.properties'), (0, properties_2.propertiesWith)(props, {
                'online-mode': 'false',
                'level-name': world,
                'server-port': String(port),
                'motd': `ChaldLauncher: ${config.name || world}`,
            }));
            // Vanilla checks eula.txt, not server.properties — accept it on the user's behalf.
            await fs.writeFile(path.join(server, 'eula.txt'), 'eula=true\n');
            const java = await this.d.ensureJava(settings.javaPath, jarSpec.javaMajor, report, ac.signal);
            const maxMb = Math.max(512, config.memoryLimitMb ?? settings.memoryMaxMb);
            const minMb = Math.min(Math.max(512, settings.memoryMinMb), maxMb);
            const jvmArgs = [`-Xms${minMb}M`, `-Xmx${maxMb}M`];
            if (config.cpuLimit !== null) {
                const cores = Math.max(1, os.cpus().length || 1);
                const effective = Math.max(1, Math.min(cores, Math.round(cores * config.cpuLimit / 100)));
                jvmArgs.push(`-XX:ActiveProcessorCount=${effective}`);
            }
            // Forge/NeoForge are launched through generated @args files; their memory settings live here.
            if (jarSpec.launch)
                await fs.writeFile(path.join(server, 'user_jvm_args.txt'), `${jvmArgs.join('\n')}\n`);
            const launchArgs = jarSpec.launch
                ? [`@${jarSpec.launch.argsFile}`, 'nogui']
                : [...jvmArgs, '-jar', jarSpec.jar, 'nogui'];
            const info = {
                instanceId: config.instanceId,
                world,
                version,
                port,
                path: server,
                jar: jarSpec.jar,
                ...(config.createdAt ? {
                    serverId: config.id,
                    name: config.name,
                    core: config.core,
                    sharedWorld: config.sharedWorld,
                    createdAt: config.createdAt,
                } : {}),
            };
            this.logs.set(key, []);
            const child = (0, node_child_process_1.spawn)(java, launchArgs, {
                cwd: server, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
            });
            this.procs.set(key, child);
            this.runtimeConfigs.set(key, config);
            this.limitStopped.delete(key);
            this.stats.delete(key);
            this.startedAt.set(key, Date.now());
            this.exits.delete(key);
            this.pushLog(key, `[server] ${config.name || world} · ${jarSpec.label} · Minecraft ${version} · порт ${port} · online-mode=false`);
            this.pushLog(key, `[server] ограничения: CPU ${config.cpuLimit === null ? 'без лимита' : `${config.cpuLimit}%`}, RAM ${config.memoryLimitMb === null ? 'глобально' : `${config.memoryLimitMb} MiB`}, диск ${config.diskLimitGb === null ? 'без лимита' : `${config.diskLimitGb} GiB`}`);
            if (config.sharedWorld)
                this.pushLog(key, '[server] общий мир: изменения сохраняются прямо в saves инстанса');
            const pipe = (stream) => {
                let rest = '';
                stream.setEncoding('utf8');
                stream.on('data', (chunk) => {
                    const parts = (rest + chunk).split(/\r?\n/);
                    rest = parts.pop() ?? '';
                    for (const part of parts)
                        this.pushLog(key, part);
                });
                stream.on('end', () => { if (rest)
                    this.pushLog(key, rest); });
            };
            pipe(child.stdout);
            pipe(child.stderr);
            child.once('exit', (code, sig) => {
                const timer = this.timers.get(key);
                if (timer)
                    clearInterval(timer);
                this.timers.delete(key);
                this.sampler.forget(child.pid);
                this.procs.delete(key);
                this.aborts.delete(key);
                this.runtimeConfigs.delete(key);
                this.startedAt.delete(key);
                const exitCode = code ?? (sig ? 1 : null);
                this.exits.set(key, exitCode);
                const crashed = exitCode !== null && exitCode !== 0 && !this.limitStopped.has(key);
                this.pushLog(key, `[server] процесс завершён, код: ${code ?? sig}`);
                this.emitStatus(key, crashed ? 'crashed' : 'exited', exitCode);
            });
            await new Promise((resolve, reject) => {
                child.once('error', (err) => {
                    this.procs.delete(key);
                    this.aborts.delete(key);
                    reject(new errors_1.AppError('SERVER_SPAWN_FAILED', `Не удалось запустить сервер: ${err.message}`));
                });
                child.once('spawn', () => {
                    this.emitStatus(key, 'running', null);
                    if (process.platform !== 'win32' && child.pid && config.cpuLimit !== null) {
                        const nice = config.cpuLimit >= 75 ? 0 : config.cpuLimit >= 40 ? 5 : config.cpuLimit >= 15 ? 10 : 15;
                        (0, node_child_process_1.execFile)('renice', ['-n', String(nice), '-p', String(child.pid)], (err) => {
                            if (!err)
                                this.pushLog(key, `[server] приоритет CPU снижен (nice ${nice})`);
                        });
                    }
                    const timer = setInterval(() => void this.sample(this.runtimeConfigs.get(key) ?? config, key, child.pid), 1000);
                    timer.unref();
                    this.timers.set(key, timer);
                    resolve();
                });
            });
            await (0, storage_1.writeJsonAtomic)(path.join(server, STATE_FILE), info);
            this.progress(key, `Сервер запущен на порту ${port}`, 1, 'done');
            return { ...info, running: true, exitCode: null };
        }
        catch (e) {
            this.aborts.delete(key);
            this.progress(key, 'Не удалось запустить сервер', null, 'error');
            throw e;
        }
    }
}
exports.ServerHostService = ServerHostService;
//# sourceMappingURL=serverHost.js.map