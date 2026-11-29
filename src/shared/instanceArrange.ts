/**
 * Pure helpers for the instances menu. The menu has two groups: pinned (always first) and the rest.
 * An arrangement is the full visual order of instance ids plus the set of pinned ids; the backends
 * persist `sortOrder` from the index and `pinned` from that set.
 */
export interface Arrangement {
  ids: string[];
  pinnedIds: string[];
}

/** Toggling a pin moves the instance to the top of the group it joins. */
export function arrangementAfterPin(a: Arrangement, id: string, pinned: boolean): Arrangement {
  const without = a.ids.filter((x) => x !== id);
  const pinnedIds = a.pinnedIds.filter((x) => x !== id);
  if (pinned) pinnedIds.push(id);
  const firstUnpinned = without.find((x) => !pinnedIds.includes(x));
  const at = pinned ? 0 : firstUnpinned ? without.indexOf(firstUnpinned) : without.length;
  const ids = [...without];
  ids.splice(at, 0, id);
  return { ids, pinnedIds };
}

/**
 * Moving a card onto another one reorders the ids. Dropping across the pinned/unpinned boundary
 * also changes the pin flag, so what the user sees is exactly what gets persisted.
 */
export function arrangementAfterMove(
  a: Arrangement,
  sourceId: string,
  targetId: string,
  after: boolean,
): Arrangement | null {
  if (sourceId === targetId || !a.ids.includes(sourceId) || !a.ids.includes(targetId)) return null;
  const sourcePinned = a.pinnedIds.includes(sourceId);
  const targetPinned = a.pinnedIds.includes(targetId);
  const ids = a.ids.filter((x) => x !== sourceId);
  const target = ids.indexOf(targetId);
  ids.splice(target + (after ? 1 : 0), 0, sourceId);
  const pinnedIds = a.pinnedIds.filter((x) => x !== sourceId);
  if (targetPinned) pinnedIds.push(sourceId);
  return { ids, pinnedIds: sourcePinned === targetPinned ? a.pinnedIds : pinnedIds };
}
