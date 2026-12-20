"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_HOME_SIDE_ORDER = exports.DEFAULT_HOME_BOTTOM_TILES = exports.DEFAULT_HOME_RAIL_TILES = exports.HOME_TILE_SIZES = exports.HOME_SIDE_IDS = exports.HOME_TILE_IDS = void 0;
exports.normalizeHomeTileLayout = normalizeHomeTileLayout;
exports.normalizeHomeSideOrder = normalizeHomeSideOrder;
exports.moveHomeTile = moveHomeTile;
exports.moveHomeSide = moveHomeSide;
/** All shortcut tiles that can be placed on the new-design home screen. */
exports.HOME_TILE_IDS = ['wardrobe', 'friends', 'mods', 'modrinth', 'ai', 'support'];
/** Right-column cards of the new-design home screen. */
exports.HOME_SIDE_IDS = ['recent', 'sections', 'status'];
exports.HOME_TILE_SIZES = ['compact', 'normal', 'large'];
exports.DEFAULT_HOME_RAIL_TILES = ['wardrobe', 'friends', 'mods'];
exports.DEFAULT_HOME_BOTTOM_TILES = ['modrinth', 'ai', 'support'];
exports.DEFAULT_HOME_SIDE_ORDER = ['recent', 'sections', 'status'];
const isHomeTile = (value) => typeof value === 'string' && exports.HOME_TILE_IDS.includes(value);
const isHomeSide = (value) => typeof value === 'string' && exports.HOME_SIDE_IDS.includes(value);
/**
 * Keeps every tile exactly once across the left rail and the bottom row.
 * Unknown/duplicate ids are dropped; tiles missing from old settings return to their default zone.
 */
function normalizeHomeTileLayout(rail, bottom) {
    const seen = new Set();
    const take = (source) => {
        if (!Array.isArray(source))
            return [];
        const out = [];
        for (const item of source) {
            if (!isHomeTile(item) || seen.has(item))
                continue;
            seen.add(item);
            out.push(item);
        }
        return out;
    };
    const nextRail = take(rail);
    const nextBottom = take(bottom);
    for (const id of exports.HOME_TILE_IDS) {
        if (seen.has(id))
            continue;
        if (exports.DEFAULT_HOME_RAIL_TILES.includes(id))
            nextRail.push(id);
        else
            nextBottom.push(id);
    }
    return { rail: nextRail, bottom: nextBottom };
}
/** Makes sure all right-column cards are present once, in a valid order. */
function normalizeHomeSideOrder(order) {
    const out = [];
    if (Array.isArray(order)) {
        for (const item of order) {
            if (isHomeSide(item) && !out.includes(item))
                out.push(item);
        }
    }
    for (const id of exports.DEFAULT_HOME_SIDE_ORDER) {
        if (!out.includes(id))
            out.push(id);
    }
    return out;
}
/** Moves a shortcut tile to another zone (or inserts it before `index` in the same zone). */
function moveHomeTile(layout, id, target, index) {
    const rail = layout.rail.filter((x) => x !== id);
    const bottom = layout.bottom.filter((x) => x !== id);
    const list = target === 'rail' ? rail : bottom;
    const at = index === undefined ? list.length : Math.max(0, Math.min(list.length, index));
    list.splice(at, 0, id);
    return { rail, bottom };
}
/** Moves a right-column card to another position. */
function moveHomeSide(order, id, index) {
    const next = order.filter((x) => x !== id);
    const at = index === undefined ? next.length : Math.max(0, Math.min(next.length, index));
    next.splice(at, 0, id);
    return next;
}
//# sourceMappingURL=home.js.map