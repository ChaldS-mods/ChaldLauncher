/**
 * Contract shared by the Electron and Tauri server hosts for incremental instance sync.
 * The server keeps its own copies so editing configs on the server never gets undone at
 * the next launch; only changes made in the source instance are brought over.
 */

export const SYNC_MANIFEST = 'chald-sync.json';

/**
 * Client/render-only mods. They crash a dedicated server with `invalid dist DEDICATED_SERVER`
 * on Forge, so they are never copied into a server folder (and are cleaned up there).
 * Matching is done on a lowercased name with `-`, `_`, spaces and apostrophes removed.
 * The marker must start the file name: `iris-1.2.jar` is client-only, while a
 * `my-iris-modpack-core.jar` is somebody's pack and must still be copied.
 */
export const CLIENT_ONLY_MOD_MARKERS = [
  'oculus',
  'iris',
  'embeddium',
  'sodium',
  'optifine',
  'dynamiclights',
  'xaeros', // Xaero's Minimap / World Map / Better PVP — all client-side
  'journeymap',
  'inventoryhud',
  'fancymenu',
  'driploadingscreen',
  'itemphysic',
  'cubeswithoutborders',
  'blur',
  '3dskinlayers',
  'entityculling',
] as const;

export function isClientOnlyMod(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[\s_'-]+/g, '');
  return CLIENT_ONLY_MOD_MARKERS.some((marker) => normalized.startsWith(marker));
}

/** One synced file/directory link. `dst*` are recorded right after the copy was made. */
export interface SyncEntry {
  size: number;
  mtime: number;
  /** Nanosecond stamps: Windows filesystems can miss a quick edit within the same millisecond. */
  mtimeNs?: string;
  /** symlink target; absent for regular files */
  target?: string;
  dstSize: number;
  dstMtime: number;
  dstMtimeNs?: string;
}

export interface SyncManifest {
  version: 1;
  files: Record<string, SyncEntry>;
}

export interface ServerSyncResult {
  copied: number;
  updated: number;
  preserved: number;
  removed: number;
  skippedMods: string[];
}

export function emptySyncResult(): ServerSyncResult {
  return { copied: 0, updated: 0, preserved: 0, removed: 0, skippedMods: [] };
}
