import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import type { LoaderVersionEntry, ServerCoreId } from '../shared/types';
import { downloadFile } from './download';
import { AppError } from './errors';
import { installerUrl } from './forgeInstall';
import { loadResolvedVersion } from './installer';
import { netJson } from './net';
import { fabricLoaders, forgeLoaders, neoforgeLoaders, versionPaths, type VersionCatalog } from './versions';

const run = promisify(execFile);

type Report = (label: string, fraction: number | null) => void;

export interface ServerJar {
  /** Absolute path to the prepared jar. */
  jar: string;
  /** Human-readable core name for logs. */
  label: string;
  /** Java major version required by this Minecraft version. */
  javaMajor: number;
  /**
   * Forge and NeoForge generate a server bundle instead of a runnable jar: the launcher must
   * use the generated `@args.txt` files rather than `-jar <jar>`.
   */
  launch?: { argsFile: string };
}

interface CoreDeps {
  dirs: import('./dirs').SharedDirs;
  catalog: VersionCatalog;
  report: Report;
  signal: AbortSignal;
  /** Working directory of this server; installers unpack their server bundle here. */
  serverDir: string;
  /** Java executable suitable for this Minecraft version (installers run processors). */
  java: (javaMajor: number) => Promise<string>;
}

/** Loads (or downloads) the resolved version JSON; server cores need its Java version. */
async function ensureVersion(d: CoreDeps, version: string) {
  try {
    return await loadResolvedVersion(d.dirs, version);
  } catch {
    const entry = await d.catalog.find(version);
    const vp = versionPaths(d.dirs.versions, entry.id);
    d.report(`Сервер: описание Minecraft ${version}…`, null);
    await downloadFile({
      url: entry.url,
      dest: vp.json,
      sha1: entry.sha1,
      purpose: `Сервер: описание Minecraft ${version}`,
    }, { signal: d.signal });
    return loadResolvedVersion(d.dirs, entry.id);
  }
}

interface Artifact {
  url: string;
  size?: number;
  checksums?: { sha256?: string };
}

function pickLoader(list: LoaderVersionEntry[], label: string): string {
  const chosen = list.find((v) => v.recommended) ?? list.find((v) => v.stable) ?? list[0];
  if (!chosen) throw new AppError('SERVER_NO_JAR', `${label} не публикует ядро для этой версии Minecraft`);
  return chosen.version;
}

/** Downloads a jar into the shared version cache with a progress callback. */
async function downloadJar(
  d: CoreDeps,
  spec: { url: string; dest: string; sha256?: string; size?: number; purpose: string; label: string },
): Promise<void> {
  d.report(spec.label, null);
  let done = 0;
  await downloadFile({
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

interface FillBuild {
  id: number;
  downloads?: Record<string, Artifact>;
}

/** fill.papermc.io is the API the official download page uses; api.papermc.io/v2 is sunset. */
async function fillJar(
  project: 'paper' | 'folia' | 'waterfall' | 'velocity',
  version: string,
  javaMajor: number,
  d: CoreDeps,
): Promise<ServerJar> {
  const base = `https://fill.papermc.io/v3/projects/${project}`;
  const versions = await netJson<{ versions?: string[] }>(`${base}/versions`, {
    purpose: `Сервер: версии ${project}`, signal: d.signal,
  });
  const available = versions.versions ?? [];
  // Velocity has its own version line (4.x), unrelated to the Minecraft version of the instance.
  const selected = project === 'velocity'
    ? available[available.length - 1]
    : available.find((v) => v === version) ?? available.find((v) => v.startsWith(`${version}.`));
  if (!selected) throw new AppError('SERVER_NO_JAR', `${project} не публикует ядро для Minecraft ${version}`);
  d.report(`Сервер: поиск сборки ${project}…`, null);
  const api = await netJson<FillBuild>(`${base}/versions/${encodeURIComponent(selected)}/builds/latest`, {
    purpose: `Сервер: последняя сборка ${project} для ${selected}`, signal: d.signal,
  });
  const artifact = api.downloads?.['server:default'];
  if (!artifact?.url) throw new AppError('SERVER_NO_JAR', `${project} не публикует ядро для ${selected}`);
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, `${project}-${selected}-${api.id}.jar`);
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

interface LeafBuild {
  id?: number;
  build?: number;
  downloads?: Record<string, Artifact>;
}

async function leafJar(version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> {
  d.report('Сервер: поиск сборки Leaf…', null);
  const api = await netJson<LeafBuild>(
    `https://dl.leafmc.one/v3/projects/leaf/versions/${encodeURIComponent(version)}/builds/latest`,
    { purpose: `Сервер: последняя сборка Leaf для ${version}`, signal: d.signal },
  );
  const build = api.id ?? api.build;
  if (build === undefined) throw new AppError('SERVER_NO_JAR', `Leaf не публикует ядро для Minecraft ${version}`);
  const artifact = api.downloads?.['server:default'] ?? {
    url: `https://dl-data.leafmc.one/leaf/${encodeURIComponent(version)}/${build}/leaf-${encodeURIComponent(version)}-${build}.jar`,
  };
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, `leaf-${version}-${build}.jar`);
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

interface MohistBuild {
  id: number;
  file_sha256?: string;
}

async function mohistJar(version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> {
  d.report('Сервер: поиск сборки Mohist…', null);
  const api = await netJson<MohistBuild>(
    `https://api.mohistmc.com/project/mohist/${encodeURIComponent(version)}/builds/latest`,
    { purpose: `Сервер: последняя сборка Mohist для ${version}`, signal: d.signal },
  );
  if (!api.id) throw new AppError('SERVER_NO_JAR', `Mohist не публикует ядро для Minecraft ${version}`);
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, `mohist-${version}-${api.id}.jar`);
  await downloadJar(d, {
    url: `https://api.mohistmc.com/project/mohist/${encodeURIComponent(version)}/builds/${api.id}/download`,
    dest: jar,
    sha256: api.file_sha256,
    purpose: `Сервер: ядро Mohist ${version}`,
    label: 'Сервер: скачивание Mohist…',
  });
  return { jar, label: `mohist #${api.id}`, javaMajor };
}

interface MagmaVersion {
  version: string;
  launcherUrl?: string;
  minecraftVersion?: string;
}

async function magmaJar(javaMajor: number, d: CoreDeps): Promise<ServerJar> {
  d.report('Сервер: поиск сборки Magma…', null);
  const api = await netJson<MagmaVersion>('https://magmafoundation.org/api/versions/latest?limit=1', {
    purpose: 'Сервер: последняя сборка Magma', signal: d.signal,
  });
  if (!api.launcherUrl) throw new AppError('SERVER_NO_JAR', 'Magma не предоставил ссылку на ядро');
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
async function spigotJar(version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> {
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
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new AppError('SERVER_BUILD_FAILED', `BuildTools не смог собрать Spigot (нужен Git и Java ${javaMajor}): ${msg}`);
  }
  const built = path.join(dir, `spigot-${version}.jar`);
  if (!(await fs.stat(built).catch(() => null))?.isFile()) {
    throw new AppError('SERVER_NO_JAR', `BuildTools не создал spigot-${version}.jar`);
  }
  d.report('Сервер: Spigot собран', 1);
  return { jar: built, label: `spigot ${version}`, javaMajor };
}

interface InstallerArtifact {
  installer: string;
  argsFile: string;
  label: string;
}

/** Forge/NeoForge/Quilt installers generate a server bundle in the server directory. */
async function installedServer(
  artifact: InstallerArtifact,
  javaMajor: number,
  d: CoreDeps,
  args: string[],
): Promise<ServerJar> {
  const java = await d.java(javaMajor);
  d.report(`Сервер: установка ${artifact.label}…`, null);
  try {
    await run(java, ['-jar', artifact.installer, ...args], {
      cwd: d.serverDir, timeout: 15 * 60_000, maxBuffer: 20 * 1024 * 1024, signal: d.signal,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new AppError('SERVER_BUILD_FAILED', `Установщик ${artifact.label} не смог подготовить сервер: ${msg}`);
  }
  const generated = path.join(d.serverDir, artifact.argsFile);
  if (!(await fs.stat(generated).catch(() => null))?.isFile()) {
    throw new AppError('SERVER_NO_JAR', `${artifact.label} не создал файл запуска ${artifact.argsFile}`);
  }
  d.report(`Сервер: ${artifact.label} установлен`, 1);
  return {
    jar: generated,
    label: artifact.label,
    javaMajor,
    launch: { argsFile: artifact.argsFile.split(path.sep).join('/') },
  };
}

async function fabricJar(version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> {
  const loader = pickLoader(await fabricLoaders(version), 'Fabric');
  const installers = await netJson<{ version: string; stable?: boolean }[]>(
    'https://meta.fabricmc.net/v2/versions/installer',
    { purpose: 'Сервер: версии установщика Fabric', signal: d.signal },
  );
  const installer = installers.find((v) => v.stable)?.version ?? installers[0]?.version;
  if (!installer) throw new AppError('SERVER_NO_JAR', 'Не найден установщик Fabric');
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, `fabric-${version}-${loader}.jar`);
  await downloadJar(d, {
    url: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(version)}/${encodeURIComponent(loader)}/${encodeURIComponent(installer)}/server/jar`,
    dest: jar,
    purpose: `Сервер: ядро Fabric ${version}`,
    label: 'Сервер: скачивание Fabric…',
  });
  return { jar, label: `fabric ${loader}`, javaMajor };
}

async function forgeLikeJar(
  core: 'forge' | 'neoforge',
  version: string,
  javaMajor: number,
  d: CoreDeps,
): Promise<ServerJar> {
  const list = core === 'forge' ? await forgeLoaders(version) : await neoforgeLoaders(version);
  const loader = pickLoader(list, core === 'forge' ? 'Forge' : 'NeoForge');
  const installer = installerUrl(core, version, loader);
  const installerFile = path.join(versionPaths(d.dirs.versions, version).dir, path.basename(new URL(installer).pathname));
  await downloadJar(d, {
    url: installer,
    dest: installerFile,
    purpose: `Сервер: установщик ${core} ${version}`,
    label: `Сервер: скачивание ${core}…`,
  });
  const full = core === 'forge' ? `${version}-${loader}` : loader;
  const coord = core === 'forge' ? `net/minecraftforge/forge/${full}` : `net/neoforged/neoforge/${full}`;
  const argsFile = `libraries/${coord}/${process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt'}`;
  return installedServer(
    { installer: installerFile, argsFile, label: core === 'forge' ? `forge ${full}` : `neoforge ${full}` },
    javaMajor,
    d,
    ['--installServer'],
  );
}

async function quiltJar(version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> {
  const installerFile = path.join(d.dirs.versions, 'quilt', 'quilt-installer.jar');
  await downloadJar(d, {
    url: 'https://quiltmc.org/api/v1/download-latest-installer/java-universal',
    dest: installerFile,
    purpose: 'Сервер: установщик Quilt',
    label: 'Сервер: скачивание Quilt…',
  });
  const generated = await installedServer(
    { installer: installerFile, argsFile: 'quilt-server-launch.jar', label: `quilt ${version}` },
    javaMajor,
    d,
    ['install', 'server', version, '--download-server'],
  );
  // Quilt produces a runnable bootstrap jar, not an @args file.
  return { jar: generated.jar, label: generated.label, javaMajor };
}

const vanillaJar = async (json: { downloads?: { server?: { url?: string; sha1?: string; size?: number } } }, version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> => {
  const artifact = json.downloads?.server;
  if (!artifact?.url) {
    throw new AppError('SERVER_NO_JAR', `У Minecraft ${version} нет серверного ядра в описании версии`);
  }
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, 'server.jar');
  d.report('Сервер: скачивание vanilla-ядра…', null);
  let done = 0;
  await downloadFile({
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

const purpurJar = async (version: string, javaMajor: number, d: CoreDeps): Promise<ServerJar> => {
  d.report('Сервер: поиск сборки Purpur…', null);
  const api = await netJson<{ build?: string | number }>(
    `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/latest`,
    { purpose: `Сервер: последняя сборка Purpur для ${version}`, signal: d.signal },
  );
  if (!api.build) throw new AppError('SERVER_NO_JAR', `Purpur не публикует ядро для Minecraft ${version}`);
  const build = String(api.build);
  const jar = path.join(versionPaths(d.dirs.versions, version).dir, `purpur-${version}-${build}.jar`);
  await downloadJar(d, {
    url: `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(version)}/${encodeURIComponent(build)}/download`,
    dest: jar,
    purpose: `Сервер: ядро Purpur ${version}`,
    label: 'Сервер: скачивание Purpur…',
  });
  return { jar, label: `purpur #${build}`, javaMajor };
};

/** Resolves and downloads the requested server core. Jars are shared between servers in the version cache. */
export async function prepareServerJar(core: ServerCoreId, version: string, d: CoreDeps): Promise<ServerJar> {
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

export const SERVER_CORE_LABELS: Record<ServerCoreId, string> = {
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
