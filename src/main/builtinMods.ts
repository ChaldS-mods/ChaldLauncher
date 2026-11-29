import * as path from 'node:path';
import type { BuiltinModSpec } from '../shared/builtinMods';
import { builtinModsFor } from '../shared/builtinMods';
import { downloadFile, isFileValid } from './download';

export interface InstallBuiltinModsOptions {
  gameDir: string;
  mcVersion: string;
  loaderType: string;
  loaderVersion: string | null | undefined;
  signal?: AbortSignal;
  onProgress?: (label: string) => void;
}

/** Downloads the launcher's own mods into an instance; existing valid copies are kept. */
export async function installBuiltinMods(options: InstallBuiltinModsOptions): Promise<string[]> {
  const mods: readonly BuiltinModSpec[] = builtinModsFor(
    options.mcVersion,
    options.loaderType,
    options.loaderVersion,
  );
  if (mods.length === 0) return [];

  const installed: string[] = [];
  for (const mod of mods) {
    options.signal?.throwIfAborted();
    const dest = path.join(options.gameDir, 'mods', mod.file);
    options.onProgress?.(`Устанавливаю ${mod.id}…`);
    const valid = await isFileValid(dest, {
      sha1: mod.sha1,
      sha256: mod.sha256,
      size: mod.size,
    });
    if (!valid) {
      await downloadFile(
        {
          url: mod.url,
          dest,
          sha1: mod.sha1,
          sha256: mod.sha256,
          size: mod.size,
          purpose: `builtin:${mod.id}`,
        },
        { signal: options.signal },
      );
    }
    installed.push(mod.file);
  }
  return installed;
}
