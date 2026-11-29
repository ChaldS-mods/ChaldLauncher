"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.arrangementAfterPin = arrangementAfterPin;
exports.arrangementAfterMove = arrangementAfterMove;
/** Toggling a pin moves the instance to the top of the group it joins. */
function arrangementAfterPin(a, id, pinned) {
    const without = a.ids.filter((x) => x !== id);
    const pinnedIds = a.pinnedIds.filter((x) => x !== id);
    if (pinned)
        pinnedIds.push(id);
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
function arrangementAfterMove(a, sourceId, targetId, after) {
    if (sourceId === targetId || !a.ids.includes(sourceId) || !a.ids.includes(targetId))
        return null;
    const sourcePinned = a.pinnedIds.includes(sourceId);
    const targetPinned = a.pinnedIds.includes(targetId);
    const ids = a.ids.filter((x) => x !== sourceId);
    const target = ids.indexOf(targetId);
    ids.splice(target + (after ? 1 : 0), 0, sourceId);
    const pinnedIds = a.pinnedIds.filter((x) => x !== sourceId);
    if (targetPinned)
        pinnedIds.push(sourceId);
    return { ids, pinnedIds: sourcePinned === targetPinned ? a.pinnedIds : pinnedIds };
}
//# sourceMappingURL=instanceArrange.js.map