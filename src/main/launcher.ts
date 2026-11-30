import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import * as path from 'node:path';
import type { AppSettings, GameLogEvent, GameNoticeEvent, GameStatusEvent, OpProgress } from '../shared/types';
import type { AuthService } from './auth';
import type { SharedDirs } from './dirs';
import { AppError } from './errors';
import { ensureInjectorJar, injectorAgent } from './elyBy';
import { extractNatives, loadResolvedVersion, verifyInstall } from './installer';
import { isVirtualAssetIndex, virtualAssetsDir, type AssetIndexData } from './legacyAssets';
import { detectJava, downloadJava, javaMajor, pickJava } from './java';
import { buildLaunchCommand, redact, splitArgs } from './launchArgs';
import { countModJars, systemMemory } from './memory';
import { securityJvmArgs } from './security';
import { memoryWarning, recommendMemory } from '../shared/memory';
import type { InstanceStore } from './instances';
import { readJson } from './storage';
import { currentPlatform, resolveLibraries, type VersionJson } from './versionJson';
import { versionPaths } from './versions';

const MAX_LOG_LINES = 5000;

/** Pre-1.7 clients resolve their resources by name from `assets/virtual/<index>`. */
async function resolveGameAssetsDir(dirs: SharedDirs, version: VersionJson): Promise<string | undefined> {
  const indexId = version.assetIndex?.id ?? version.assets;
  if (!indexId) return undefined;
  const index = await readJson<AssetIndexData>(path.join(dirs.assets, 'indexes', `${indexId}.json`)).catch(() => null);
  return index && isVirtualAssetIndex(index) ? virtualAssetsDir(dirs.assets, indexId) : undefined;
}

export interface GameDeps {
  dirs: SharedDirs;
  instances: InstanceStore;
  auth: AuthService;
  getSettings: () => Promise<AppSettings>;
  launcherVersion: string;
  onProgress: (p: OpProgress) => void;
  onStatus: (e: GameStatusEvent) => void;
  onLog: (e: GameLogEvent) => void;
  onNotice?: (e: GameNoticeEvent) => void;
}

export class GameManager {
  private procs = new Map<string, ChildProcess>();
  private preparing = new Set<string>();
  private logs = new Map<string, string[]>();
  private aborts = new Map<string, AbortController>();
  /** Instances stopped by the launcher's Stop button: their clean exit is expected, not an error. */
  private stoppedByLauncher = new Set<string>();

  constructor(private d: GameDeps) {}

  activeIds(): Set<string> {
    return new Set([...this.procs.keys(), ...this.preparing]);
  }
  runningCount(): number {
    return this.procs.size;
  }
  getLogs(id: string): string[] {
    return (this.logs.get(id) ?? []).slice();
  }

  /** Crash report + latest.log tail — stdout alone rarely contains the real mod error. */
  async getCrashLogs(id: string): Promise<string[]> {
    try {
      const gameDir = await this.d.instances.gameDir(id);
      const tail = (text: string) => text.split(/\r?\n/).filter((line) => line.trim()).slice(-160);
      const out: string[] = [];
      const folder = path.join(gameDir, 'crash-reports');
      const reports = await readdir(folder).catch(() => []);
      const dated = await Promise.all(reports.filter((name) => name.toLowerCase().endsWith('.txt')).map(async (name) => {
        const file = path.join(folder, name);
        try { return { file, mtime: (await stat(file)).mtimeMs }; } catch { return null; }
      }));
      const newest = dated.filter((v): v is { file: string; mtime: number } => !!v)
        .sort((a, b) => b.mtime - a.mtime)[0];
      if (newest) out.push(...tail(await readFile(newest.file, 'utf8')));
      out.push(...tail(await readFile(path.join(gameDir, 'logs', 'latest.log'), 'utf8').catch(() => '')));
      return out;
    } catch {
      return [];
    }
  }

  private pushLog(id: string, line: string): void {
    const buf = this.logs.get(id) ?? [];
    buf.push(line);
    if (buf.length > MAX_LOG_LINES) buf.splice(0, buf.length - MAX_LOG_LINES);
    this.logs.set(id, buf);
    this.d.onLog({ instanceId: id, line });
  }

  private progress(id: string, label: string, fraction: number | null, status: OpProgress['status'] = 'running', message: string | null = null): void {
    this.d.onProgress({ opId: `launch:${id}`, kind: 'launch', instanceId: id, label, fraction, status, message });
  }

  stop(id: string): void {
    this.aborts.get(id)?.abort();
    if (this.procs.has(id)) this.stoppedByLauncher.add(id);
    this.procs.get(id)?.kill();
  }

  async launch(id: string): Promise<void> {
    if (this.procs.has(id) || this.preparing.has(id)) {
      throw new AppError('ALREADY_RUNNING', 'Этот инстанс уже запускается или запущен');
    }
    this.preparing.add(id);
    const ac = new AbortController();
    this.aborts.set(id, ac);
    try {
      await this.prepareAndSpawn(id, ac.signal);
    } catch (e) {
      const cancelled = ac.signal.aborted;
      this.progress(id, cancelled ? 'Запуск отменён' : 'Не удалось запустить', null, cancelled ? 'cancelled' : 'error', cancelled ? null : (e instanceof Error ? e.message : String(e)));
      if (cancelled) return;
      throw e;
    } finally {
      this.preparing.delete(id);
      this.aborts.delete(id);
    }
  }

  private async prepareAndSpawn(id: string, signal: AbortSignal): Promise<void> {
    const { dirs, instances } = this.d;
    const meta = await instances.readMeta(id);
    if (!meta.installed || !meta.versionId) throw new AppError('NOT_INSTALLED', 'Инстанс не установлен. Запусти установку.');
    const settings = await this.d.getSettings();

    this.progress(id, 'Проверка аккаунта…', null);
    const auth = await this.d.auth.getLaunchAuth({ offlineFallback: true });
    if (auth.offlineFallback) this.progress(id, 'Серверы лицензии недоступны: запуск в офлайн-режиме…', null);

    this.progress(id, 'Проверка файлов игры…', null);
    const problems = await verifyInstall(dirs, meta.versionId);
    if (problems.length) throw new AppError('FILES_MISSING', `${problems.join('; ')}. Запусти восстановление инстанса.`);
    const version = await loadResolvedVersion(dirs, meta.versionId);
    const requiredJava = version.javaVersion?.majorVersion ?? 8;

    const javaPath = await this.resolveJava(meta.settings.javaPath || settings.javaPath, requiredJava, id, signal);

    const platform = currentPlatform();
    const instDir = path.dirname(await instances.gameDir(id));
    const gameDir = await instances.gameDir(id);
    const nativesDir = path.join(instDir, '.natives');
    this.progress(id, 'Подготовка библиотек…', null);
    await extractNatives(resolveLibraries(version, { platform, features: {} }), dirs.libraries, nativesDir);

    let javaAgent: string | undefined;
    // authlib-injector is only used by the dedicated Ely.by account mode.
    if (settings.accountMode === 'elyby') {
      this.progress(id, 'Подготовка authlib-injector (Ely.by)…', null);
      javaAgent = injectorAgent(await ensureInjectorJar(dirs.runtime));
    }

    // Never launch with a Log4j vulnerable to 4shell, and guard FreeType fonts
    // from server resource packs (minecraft2shell) on every modern version.
    const securityArgs = await securityJvmArgs({
      runtimeDir: dirs.runtime,
      mcVersion: version.inheritsFrom ?? version.id,
      javaMajor: (await javaMajor(javaPath)) ?? requiredJava,
      libraries: resolveLibraries(version, { platform, features: {} }),
      signal,
      onProgress: (label) => this.progress(id, label, null),
    });

    const s = meta.settings;
    const width = s.width ?? settings.width;
    const height = s.height ?? settings.height;
    const fullscreen = s.fullscreen ?? settings.fullscreen;
    // Memory: the instance's own value wins; otherwise the automatic pick (computer's RAM + the instance's mods) or the global sliders.
    const { totalMb } = systemMemory();
    const auto = settings.memoryAuto && (s.memoryMinMb == null || s.memoryMaxMb == null)
      ? recommendMemory({ totalMb, modCount: await countModJars(gameDir), loader: meta.loader.type })
      : null;
    const baseMin = auto ? auto.minMb : settings.memoryMinMb;
    const baseMax = auto ? auto.maxMb : settings.memoryMaxMb;
    const maxMb = s.memoryMaxMb ?? baseMax;
    let minMb = s.memoryMinMb ?? baseMin;
    if (minMb > maxMb) {
      if (s.memoryMinMb != null) throw new AppError('SETTINGS_INVALID', 'Минимум памяти больше максимума');
      minMb = maxMb; // the minimum came from the global/auto value and the instance lowered the maximum under it
    }

    const cmd = buildLaunchCommand({
      version, platform, javaPath, gameDir, assetsDir: dirs.assets,
      gameAssetsDir: await resolveGameAssetsDir(dirs, version),
      librariesDir: dirs.libraries, nativesDir,
      clientJar: versionPaths(dirs.versions, version.inheritsFrom ?? version.id).jar,
      auth, memoryMinMb: minMb, memoryMaxMb: maxMb,
      extraJvmArgs: [...securityArgs, ...splitArgs(settings.jvmArgs), ...splitArgs(s.jvmArgs)],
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
    this.pushLog(id, `[launcher] ${redact([cmd.command, ...cmd.args].join(' '), cmd.secrets)}`);
    if (javaAgent) this.pushLog(id, '[launcher] Ely.by: authlib-injector подключён (сервер авторизации и скинов Ely.by).');
    this.pushLog(id, `[launcher] Защита включена: JNDI в Log4j отключён, шрифты и картинки под контролем (${securityArgs.length} параметров).`);
    this.pushLog(id, `[launcher] память: ${minMb}–${maxMb} МБ (${auto ? 'подобрана автоматически' : s.memoryMinMb != null && s.memoryMaxMb != null ? 'свои настройки инстанса' : 'из настроек'}), ОЗУ компьютера: ${totalMb} МБ`);
    const warn = memoryWarning(maxMb, totalMb);
    if (warn === 'exceeds-ram') this.pushLog(id, '[launcher] Предупреждение: максимум памяти больше, чем ОЗУ компьютера: игра будет сильно тормозить. Уменьши его в настройках.');
    else if (warn === 'tight') this.pushLog(id, '[launcher] Предупреждение: системе остаётся меньше 1,5 ГБ ОЗУ, возможны подвисания компьютера.');

    const child = spawn(cmd.command, cmd.args, { cwd: cmd.cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    this.procs.set(id, child);

    // Play time: saved every 2 minutes while the game runs and once more when it exits, so a crash of the launcher loses little.
    let counted = Date.now();
    const flushPlayTime = (): void => {
      const sec = Math.floor((Date.now() - counted) / 1000);
      if (sec <= 0) return;
      counted += sec * 1000;
      void instances.addPlayTime(id, sec).catch(() => undefined);
    };
    const playTimer = setInterval(flushPlayTime, 120_000);
    playTimer.unref();

    // Every listener is attached synchronously right after spawn(): an `await` in between lets the
    // 'spawn' / 'exit' events fire before anyone listens, which left the UI stuck on "Подготовка библиотек…".
    const pipeLines = (stream: NodeJS.ReadableStream) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        const parts = (rest + chunk).split(/\r?\n/);
        rest = parts.pop() ?? '';
        for (const p of parts) this.pushLog(id, redact(p, cmd.secrets));
      });
      stream.on('end', () => rest && this.pushLog(id, redact(rest, cmd.secrets)));
    };
    pipeLines(child.stdout!);
    pipeLines(child.stderr!);

    child.once('exit', (code, sig) => {
      clearInterval(playTimer);
      flushPlayTime();
      this.procs.delete(id);
      const expectedStop = this.stoppedByLauncher.delete(id);
      // Closing the Minecraft window by hand returns code 0. The launcher did not ask for it,
      // so report it as an error instead of a clean exit.
      const manualClose = !expectedStop && code === 0 && sig === null;
      // A stop requested by the launcher is never reported as a crash, even if the OS returns a non-zero kill code.
      const crashed = expectedStop ? false : manualClose || (code !== null && code !== 0) || sig !== null;
      this.pushLog(id, `[launcher] процесс завершён, код: ${code ?? sig}`);
      if (manualClose) {
        this.pushLog(id, '[launcher] ОШИБКА: игра закрыта вручную (не кнопкой «Стоп»). Считаем завершение ошибочным.');
      }
      this.d.onStatus({
        instanceId: id,
        status: crashed ? 'crashed' : 'exited',
        exitCode: code,
        ...(manualClose ? { reason: 'manual' as const } : {}),
      });
    });

    await new Promise<void>((resolve, reject) => {
      child.once('error', (err) => {
        clearInterval(playTimer);
        this.procs.delete(id);
        reject(new AppError('SPAWN_FAILED', `Не удалось запустить Java: ${err.message}`));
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
  async ensureJava(configured: string, required: number, report: (label: string, fraction: number | null) => void, signal: AbortSignal): Promise<string> {
    if (configured) {
      const major = await javaMajor(configured);
      if (major == null) throw new AppError('JAVA_INVALID', `Не удалось запустить Java по пути: ${configured}`);
      if (major < required) throw new AppError('JAVA_OLD', `Нужна Java ${required}+, указана Java ${major}`);
      return configured;
    }
    report('Поиск Java…', null);
    const found = pickJava(required, await detectJava(this.d.dirs));
    if (found) return found.path;
    return downloadJava(required, this.d.dirs, report, signal);
  }

  private resolveJava(configured: string, required: number, id: string, signal: AbortSignal): Promise<string> {
    return this.ensureJava(configured, required, (label, fraction) => this.progress(id, label, fraction), signal);
  }
}
