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
exports.GameManager = void 0;
const node_child_process_1 = require("node:child_process");
const promises_1 = require("node:fs/promises");
const path = __importStar(require("node:path"));
const errors_1 = require("./errors");
const elyBy_1 = require("./elyBy");
const installer_1 = require("./installer");
const legacyAssets_1 = require("./legacyAssets");
const java_1 = require("./java");
const launchArgs_1 = require("./launchArgs");
const memory_1 = require("./memory");
const security_1 = require("./security");
const memory_2 = require("../shared/memory");
const gameExit_1 = require("../shared/gameExit");
const storage_1 = require("./storage");
const versionJson_1 = require("./versionJson");
const versions_1 = require("./versions");
const MAX_LOG_LINES = 5000;
/** Pre-1.7 clients resolve their resources by name from `assets/virtual/<index>`. */
async function resolveGameAssetsDir(dirs, version) {
    const indexId = version.assetIndex?.id ?? version.assets;
    if (!indexId)
        return undefined;
    const index = await (0, storage_1.readJson)(path.join(dirs.assets, 'indexes', `${indexId}.json`)).catch(() => null);
    return index && (0, legacyAssets_1.isVirtualAssetIndex)(index) ? (0, legacyAssets_1.virtualAssetsDir)(dirs.assets, indexId) : undefined;
}
class GameManager {
    d;
    procs = new Map();
    preparing = new Set();
    logs = new Map();
    aborts = new Map();
    /** Instances stopped by the launcher's Stop button: their clean exit is expected, not an error. */
    stoppedByLauncher = new Set();
    constructor(d) {
        this.d = d;
    }
    activeIds() {
        return new Set([...this.procs.keys(), ...this.preparing]);
    }
    runningCount() {
        return this.procs.size;
    }
    getLogs(id) {
        return (this.logs.get(id) ?? []).slice();
    }
    /** Crash report + latest.log tail — stdout alone rarely contains the real mod error. */
    async getCrashLogs(id) {
        try {
            const gameDir = await this.d.instances.gameDir(id);
            const tail = (text) => text.split(/\r?\n/).filter((line) => line.trim()).slice(-160);
            const out = [];
            const folder = path.join(gameDir, 'crash-reports');
            const reports = await (0, promises_1.readdir)(folder).catch(() => []);
            const dated = await Promise.all(reports.filter((name) => name.toLowerCase().endsWith('.txt')).map(async (name) => {
                const file = path.join(folder, name);
                try {
                    return { file, mtime: (await (0, promises_1.stat)(file)).mtimeMs };
                }
                catch {
                    return null;
                }
            }));
            const newest = dated.filter((v) => !!v)
                .sort((a, b) => b.mtime - a.mtime)[0];
            if (newest)
                out.push(...tail(await (0, promises_1.readFile)(newest.file, 'utf8')));
            out.push(...tail(await (0, promises_1.readFile)(path.join(gameDir, 'logs', 'latest.log'), 'utf8').catch(() => '')));
            return out;
        }
        catch {
            return [];
        }
    }
    pushLog(id, line) {
        const buf = this.logs.get(id) ?? [];
        buf.push(line);
        if (buf.length > MAX_LOG_LINES)
            buf.splice(0, buf.length - MAX_LOG_LINES);
        this.logs.set(id, buf);
        this.d.onLog({ instanceId: id, line });
    }
    progress(id, label, fraction, status = 'running', message = null) {
        this.d.onProgress({ opId: `launch:${id}`, kind: 'launch', instanceId: id, label, fraction, status, message });
    }
    stop(id) {
        this.aborts.get(id)?.abort();
        if (this.procs.has(id))
            this.stoppedByLauncher.add(id);
        this.procs.get(id)?.kill();
    }
    async launch(id) {
        if (this.procs.has(id) || this.preparing.has(id)) {
            throw new errors_1.AppError('ALREADY_RUNNING', 'Этот инстанс уже запускается или запущен');
        }
        this.preparing.add(id);
        const ac = new AbortController();
        this.aborts.set(id, ac);
        try {
            await this.prepareAndSpawn(id, ac.signal);
        }
        catch (e) {
            const cancelled = ac.signal.aborted;
            this.progress(id, cancelled ? 'Запуск отменён' : 'Не удалось запустить', null, cancelled ? 'cancelled' : 'error', cancelled ? null : (e instanceof Error ? e.message : String(e)));
            if (cancelled)
                return;
            throw e;
        }
        finally {
            this.preparing.delete(id);
            this.aborts.delete(id);
        }
    }
    async prepareAndSpawn(id, signal) {
        const { dirs, instances } = this.d;
        const meta = await instances.readMeta(id);
        if (!meta.installed || !meta.versionId)
            throw new errors_1.AppError('NOT_INSTALLED', 'Инстанс не установлен. Запусти установку.');
        const settings = await this.d.getSettings();
        this.progress(id, 'Проверка аккаунта…', null);
        const auth = await this.d.auth.getLaunchAuth({ offlineFallback: true });
        if (auth.offlineFallback)
            this.progress(id, 'Серверы лицензии недоступны: запуск в офлайн-режиме…', null);
        this.progress(id, 'Проверка файлов игры…', null);
        const problems = await (0, installer_1.verifyInstall)(dirs, meta.versionId);
        if (problems.length)
            throw new errors_1.AppError('FILES_MISSING', `${problems.join('; ')}. Запусти восстановление инстанса.`);
        const version = await (0, installer_1.loadResolvedVersion)(dirs, meta.versionId);
        const requiredJava = version.javaVersion?.majorVersion ?? 8;
        const javaPath = await this.resolveJava(meta.settings.javaPath || settings.javaPath, requiredJava, id, signal);
        const platform = (0, versionJson_1.currentPlatform)();
        const instDir = path.dirname(await instances.gameDir(id));
        const gameDir = await instances.gameDir(id);
        const nativesDir = path.join(instDir, '.natives');
        this.progress(id, 'Подготовка библиотек…', null);
        await (0, installer_1.extractNatives)((0, versionJson_1.resolveLibraries)(version, { platform, features: {} }), dirs.libraries, nativesDir);
        let javaAgent;
        // authlib-injector is only used by the dedicated Ely.by account mode.
        if (settings.accountMode === 'elyby') {
            this.progress(id, 'Подготовка authlib-injector (Ely.by)…', null);
            javaAgent = (0, elyBy_1.injectorAgent)(await (0, elyBy_1.ensureInjectorJar)(dirs.runtime));
        }
        // Never launch with a Log4j vulnerable to 4shell, and guard FreeType fonts
        // from server resource packs (minecraft2shell) on every modern version.
        const securityArgs = await (0, security_1.securityJvmArgs)({
            runtimeDir: dirs.runtime,
            mcVersion: version.inheritsFrom ?? version.id,
            javaMajor: (await (0, java_1.javaMajor)(javaPath)) ?? requiredJava,
            libraries: (0, versionJson_1.resolveLibraries)(version, { platform, features: {} }),
            signal,
            onProgress: (label) => this.progress(id, label, null),
        });
        const s = meta.settings;
        const width = s.width ?? settings.width;
        const height = s.height ?? settings.height;
        const fullscreen = s.fullscreen ?? settings.fullscreen;
        // Memory: the instance's own value wins; otherwise the automatic pick (computer's RAM + the instance's mods) or the global sliders.
        const { totalMb } = (0, memory_1.systemMemory)();
        const auto = settings.memoryAuto && (s.memoryMinMb == null || s.memoryMaxMb == null)
            ? (0, memory_2.recommendMemory)({ totalMb, modCount: await (0, memory_1.countModJars)(gameDir), loader: meta.loader.type })
            : null;
        const baseMin = auto ? auto.minMb : settings.memoryMinMb;
        const baseMax = auto ? auto.maxMb : settings.memoryMaxMb;
        const maxMb = s.memoryMaxMb ?? baseMax;
        let minMb = s.memoryMinMb ?? baseMin;
        if (minMb > maxMb) {
            if (s.memoryMinMb != null)
                throw new errors_1.AppError('SETTINGS_INVALID', 'Минимум памяти больше максимума');
            minMb = maxMb; // the minimum came from the global/auto value and the instance lowered the maximum under it
        }
        const cmd = (0, launchArgs_1.buildLaunchCommand)({
            version, platform, javaPath, gameDir, assetsDir: dirs.assets,
            gameAssetsDir: await resolveGameAssetsDir(dirs, version),
            librariesDir: dirs.libraries, nativesDir,
            clientJar: (0, versions_1.versionPaths)(dirs.versions, version.inheritsFrom ?? version.id).jar,
            auth, memoryMinMb: minMb, memoryMaxMb: maxMb,
            extraJvmArgs: [...securityArgs, ...(0, launchArgs_1.splitArgs)(settings.jvmArgs), ...(0, launchArgs_1.splitArgs)(s.jvmArgs)],
            javaAgent,
            resolution: { width, height }, fullscreen,
            launcherName: 'ChaldLauncher', launcherVersion: this.d.launcherVersion,
            // Forge/NeoForge put `${version_name}.jar` into -DignoreList: it must be the vanilla jar name, or the client is loaded twice.
            versionName: (meta.loader.type === 'forge' || meta.loader.type === 'neoforge') ? version.inheritsFrom : undefined,
        });
        this.logs.set(id, []);
        this.stoppedByLauncher.delete(id);
        if (auth.offlineFallback) {
            this.pushLog(id, `[launcher] Серверы лицензии недоступны. Игра запускается офлайн с ником ${auth.name} и UUID ${auth.uuid} (как у аккаунта). Серверы с проверкой лицензии, скины и чат с подписью в этом запуске не работают.`);
            this.d.onNotice?.({ instanceId: id, kind: 'offline-fallback', name: auth.name });
        }
        this.pushLog(id, `[launcher] ${(0, launchArgs_1.redact)([cmd.command, ...cmd.args].join(' '), cmd.secrets)}`);
        if (javaAgent)
            this.pushLog(id, '[launcher] Ely.by: authlib-injector подключён (сервер авторизации и скинов Ely.by).');
        this.pushLog(id, `[launcher] Защита включена: JNDI в Log4j отключён, шрифты и картинки под контролем (${securityArgs.length} параметров).`);
        this.pushLog(id, `[launcher] память: ${minMb}–${maxMb} МБ (${auto ? 'подобрана автоматически' : s.memoryMinMb != null && s.memoryMaxMb != null ? 'свои настройки инстанса' : 'из настроек'}), ОЗУ компьютера: ${totalMb} МБ`);
        const warn = (0, memory_2.memoryWarning)(maxMb, totalMb);
        if (warn === 'exceeds-ram')
            this.pushLog(id, '[launcher] Предупреждение: максимум памяти больше, чем ОЗУ компьютера: игра будет сильно тормозить. Уменьши его в настройках.');
        else if (warn === 'tight')
            this.pushLog(id, '[launcher] Предупреждение: системе остаётся меньше 1,5 ГБ ОЗУ, возможны подвисания компьютера.');
        const child = (0, node_child_process_1.spawn)(cmd.command, cmd.args, { cwd: cmd.cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
        this.procs.set(id, child);
        // Play time: saved every 2 minutes while the game runs and once more when it exits, so a crash of the launcher loses little.
        let counted = Date.now();
        const flushPlayTime = () => {
            const sec = Math.floor((Date.now() - counted) / 1000);
            if (sec <= 0)
                return;
            counted += sec * 1000;
            void instances.addPlayTime(id, sec).catch(() => undefined);
        };
        const playTimer = setInterval(flushPlayTime, 120_000);
        playTimer.unref();
        // Every listener is attached synchronously right after spawn(): an `await` in between lets the
        // 'spawn' / 'exit' events fire before anyone listens, which left the UI stuck on "Подготовка библиотек…".
        const pipeLines = (stream) => {
            let rest = '';
            stream.setEncoding('utf8');
            stream.on('data', (chunk) => {
                const parts = (rest + chunk).split(/\r?\n/);
                rest = parts.pop() ?? '';
                for (const p of parts)
                    this.pushLog(id, (0, launchArgs_1.redact)(p, cmd.secrets));
            });
            stream.on('end', () => rest && this.pushLog(id, (0, launchArgs_1.redact)(rest, cmd.secrets)));
        };
        pipeLines(child.stdout);
        pipeLines(child.stderr);
        child.once('exit', (code, sig) => {
            clearInterval(playTimer);
            flushPlayTime();
            this.procs.delete(id);
            const expectedStop = this.stoppedByLauncher.delete(id);
            const { crashed, manual: manualClose } = (0, gameExit_1.classifyGameExit)(expectedStop, code, sig);
            this.pushLog(id, `[launcher] процесс завершён, код: ${code ?? sig}`);
            if (manualClose) {
                this.pushLog(id, '[launcher] игра закрыта вручную (не кнопкой «Стоп») — чистое завершение.');
            }
            this.d.onStatus({
                instanceId: id,
                status: crashed ? 'crashed' : 'exited',
                exitCode: code,
                ...(manualClose ? { reason: 'manual' } : {}),
            });
        });
        await new Promise((resolve, reject) => {
            child.once('error', (err) => {
                clearInterval(playTimer);
                this.procs.delete(id);
                reject(new errors_1.AppError('SPAWN_FAILED', `Не удалось запустить Java: ${err.message}`));
            });
            child.once('spawn', () => {
                this.progress(id, 'Игра запущена', 1, 'done');
                this.d.onStatus({ instanceId: id, status: 'running', exitCode: null });
                resolve();
            });
        });
        await instances.patchInternal(id, { lastPlayedAt: new Date().toISOString() }).catch(() => undefined);
    }
    /** Finds a suitable Java (configured path, installed one, or downloads Temurin). Used by launch and by loader installers. */
    async ensureJava(configured, required, report, signal) {
        if (configured) {
            const major = await (0, java_1.javaMajor)(configured);
            if (major == null)
                throw new errors_1.AppError('JAVA_INVALID', `Не удалось запустить Java по пути: ${configured}`);
            if (major < required)
                throw new errors_1.AppError('JAVA_OLD', `Нужна Java ${required}+, указана Java ${major}`);
            return configured;
        }
        report('Поиск Java…', null);
        const found = (0, java_1.pickJava)(required, await (0, java_1.detectJava)(this.d.dirs));
        if (found)
            return found.path;
        return (0, java_1.downloadJava)(required, this.d.dirs, report, signal);
    }
    resolveJava(configured, required, id, signal) {
        return this.ensureJava(configured, required, (label, fraction) => this.progress(id, label, fraction), signal);
    }
}
exports.GameManager = GameManager;
//# sourceMappingURL=launcher.js.map