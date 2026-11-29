import type { McVersionEntry } from './types';

export type McVersionFilter = 'release' | 'snapshot' | 'old' | 'all';

/** Pre-1.7 versions are still ordinary Minecraft releases. */
export function isOldMcVersion(version: McVersionEntry): boolean {
  return version.type === 'old_beta' || version.type === 'old_alpha';
}

export interface VersionListOptions {
  /** Tab used by the Versions page. When omitted, the wizard/dialog mode is used. */
  filter?: McVersionFilter;
  showSnapshots?: boolean;
  /** Old alpha/beta versions are shown by default so every version can be picked. */
  showOld?: boolean;
  query?: string;
  /** Version ids that must remain visible (the selected or currently installed version). */
  pinned?: readonly string[];
}

/** One filter for the Versions page, the create wizard and the change-version dialog. */
export function filterVersions(versions: readonly McVersionEntry[], options: VersionListOptions = {}): McVersionEntry[] {
  const { filter, showSnapshots = false, showOld = true, query = '', pinned = [] } = options;
  const q = query.trim().toLowerCase();
  const pins = new Set(pinned);
  return versions.filter((version) => {
    if (filter) {
      if (filter === 'release' && version.type !== 'release') return false;
      if (filter === 'snapshot' && version.type !== 'snapshot') return false;
      if (filter === 'old' && !isOldMcVersion(version)) return false;
    } else if (
      version.type !== 'release' &&
      !pins.has(version.id) &&
      !(showOld && isOldMcVersion(version)) &&
      !(showSnapshots && version.type === 'snapshot')
    ) {
      return false;
    }
    return !q || version.id.toLowerCase().includes(q);
  });
}
