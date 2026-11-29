import { statSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { resolveInside } from './paths';

export interface AssetIndexData {
  objects: Record<string, { hash: string; size?: number }>;
  /** Used by 1.6.x (`legacy`) and by pre-1.6 (`pre-1.6`). */
  virtual?: boolean;
  map_to_resources?: boolean;
}

export interface VirtualAssetTarget {
  source: string;
  dest: string;
}

/** Old clients read resources from a plain folder, not from the content-addressed objects store. */
export function isVirtualAssetIndex(index: AssetIndexData): boolean {
  return index.virtual === true || index.map_to_resources === true;
}

export function virtualAssetsDir(assetsDir: string, indexId: string): string {
  return resolveInside(assetsDir, 'virtual', indexId);
}

/** Where each hashed object has to appear for the game to find it by its resource name. */
export function virtualAssetTargets(assetsDir: string, indexId: string, objects: AssetIndexData['objects']): VirtualAssetTarget[] {
  const root = virtualAssetsDir(assetsDir, indexId);
  return Object.entries(objects).map(([name, object]) => ({
    source: resolveInside(assetsDir, 'objects', object.hash.slice(0, 2), object.hash),
    dest: resolveInside(root, name),
  }));
}

/**
 * Materialise the legacy `assets/virtual/<index>` tree. Hard links are preferred (no duplicate data);
 * a copy is used when links are unavailable (different filesystem, Windows without the right).
 */
export async function materializeVirtualAssets(assetsDir: string, indexId: string, objects: AssetIndexData['objects']): Promise<void> {
  for (const { source, dest } of virtualAssetTargets(assetsDir, indexId, objects)) {
    try {
      const src = await fs.stat(source);
      const dst = await fs.stat(dest);
      if (dst.size === src.size) continue;
    } catch {
      /* missing or unreadable: (re)create below */
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.rm(dest, { force: true }); // stale file with the same name but a different size
    try {
      await fs.link(source, dest);
    } catch {
      await fs.copyFile(source, dest);
    }
  }
}

/** Used by `verifyInstall`: reports virtual files that were never materialised. */
export function missingVirtualAssets(assetsDir: string, indexId: string, objects: AssetIndexData['objects']): number {
  let missing = 0;
  for (const { dest } of virtualAssetTargets(assetsDir, indexId, objects)) {
    try {
      statSync(dest);
    } catch {
      missing++;
    }
  }
  return missing;
}
