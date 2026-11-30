import * as path from 'node:path';
import {
  FONT_GUARD,
  LOG4J_HARDENING_ARGS,
  isVulnerableLog4j,
  log4jCoreVersion,
  needsFontGuard,
} from '../shared/security';
import { downloadFile } from './download';
import { AppError } from './errors';
import type { ResolvedLibrary } from './versionJson';

export interface SecurityArgsOptions {
  runtimeDir: string;
  mcVersion: string;
  javaMajor: number;
  /** All libraries on the launch classpath, used to catch old Log4j. */
  libraries: readonly ResolvedLibrary[];
  signal?: AbortSignal;
  onProgress?: (label: string) => void;
}

/**
 * JVM arguments added to every launch. A cached agent is reused only when its
 * SHA-256 and size match the pinned release, so a tampered jar can never run.
 */
export async function securityJvmArgs(options: SecurityArgsOptions): Promise<string[]> {
  const args: string[] = [...LOG4J_HARDENING_ARGS];

  for (const lib of options.libraries) {
    const version = log4jCoreVersion(lib.name);
    if (version && isVulnerableLog4j(version)) {
      throw new AppError(
        'LOG4J_VULNERABLE',
        `В версии игры используется уязвимая Log4j ${version} (4shell). Запуск заблокирован: выбери версию Minecraft с Log4j 2.17.1 или новее.`,
      );
    }
  }

  if (!needsFontGuard(options.mcVersion, options.javaMajor)) return args;

  options.onProgress?.('Проверка защиты от minecraft2shell…');
  const jar = path.join(options.runtimeDir, 'security', FONT_GUARD.file);
  await downloadFile(
    {
      url: FONT_GUARD.url,
      dest: jar,
      sha256: FONT_GUARD.sha256,
      size: FONT_GUARD.size,
      purpose: `Защита шрифтов: m2sfix ${FONT_GUARD.version}`,
    },
    { signal: options.signal },
  );
  args.push(`-javaagent:${jar}`);
  return args;
}
