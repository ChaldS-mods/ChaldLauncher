/** All shortcut tiles that can be placed on the new-design home screen. */
export const HOME_TILE_IDS = ['wardrobe', 'friends', 'mods', 'modrinth', 'ai', 'support'] as const;
export type HomeTileId = (typeof HOME_TILE_IDS)[number];

/** Right-column cards of the new-design home screen. */
export const HOME_SIDE_IDS = ['recent', 'sections', 'status'] as const;
export type HomeSideId = (typeof HOME_SIDE_IDS)[number];

export const HOME_TILE_SIZES = ['compact', 'normal', 'large'] as const;
export type HomeTileSize = (typeof HOME_TILE_SIZES)[number];

export const DEFAULT_HOME_RAIL_TILES: HomeTileId[] = ['wardrobe', 'friends', 'mods'];
export const DEFAULT_HOME_BOTTOM_TILES: HomeTileId[] = ['modrinth', 'ai', 'support'];
export const DEFAULT_HOME_SIDE_ORDER: HomeSideId[] = ['recent', 'sections', 'status'];

export interface HomeTileLayout {
  rail: HomeTileId[];
  bottom: HomeTileId[];
}

const isHomeTile = (value: unknown): value is HomeTileId =>
  typeof value === 'string' && (HOME_TILE_IDS as readonly string[]).includes(value);
const isHomeSide = (value: unknown): value is HomeSideId =>
  typeof value === 'string' && (HOME_SIDE_IDS as readonly string[]).includes(value);

/**
 * Keeps every tile exactly once across the left rail and the bottom row.
 * Unknown/duplicate ids are dropped; tiles missing from old settings return to their default zone.
 */
export function normalizeHomeTileLayout(rail: unknown, bottom: unknown): HomeTileLayout {
  const seen = new Set<HomeTileId>();
  const take = (source: unknown): HomeTileId[] => {
    if (!Array.isArray(source)) return [];
    const out: HomeTileId[] = [];
    for (const item of source) {
      if (!isHomeTile(item) || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  };
  const nextRail = take(rail);
  const nextBottom = take(bottom);
  for (const id of HOME_TILE_IDS) {
    if (seen.has(id)) continue;
    if (DEFAULT_HOME_RAIL_TILES.includes(id)) nextRail.push(id);
    else nextBottom.push(id);
  }
  return { rail: nextRail, bottom: nextBottom };
}

/** Makes sure all right-column cards are present once, in a valid order. */
export function normalizeHomeSideOrder(order: unknown): HomeSideId[] {
  const out: HomeSideId[] = [];
  if (Array.isArray(order)) {
    for (const item of order) {
      if (isHomeSide(item) && !out.includes(item)) out.push(item);
    }
  }
  for (const id of DEFAULT_HOME_SIDE_ORDER) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Moves a shortcut tile to another zone (or inserts it before `index` in the same zone). */
export function moveHomeTile(
  layout: HomeTileLayout,
  id: HomeTileId,
  target: 'rail' | 'bottom',
  index?: number,
): HomeTileLayout {
  const rail = layout.rail.filter((x) => x !== id);
  const bottom = layout.bottom.filter((x) => x !== id);
  const list = target === 'rail' ? rail : bottom;
  const at = index === undefined ? list.length : Math.max(0, Math.min(list.length, index));
  list.splice(at, 0, id);
  return { rail, bottom };
}

/** Moves a right-column card to another position. */
export function moveHomeSide(order: HomeSideId[], id: HomeSideId, index?: number): HomeSideId[] {
  const next = order.filter((x) => x !== id);
  const at = index === undefined ? next.length : Math.max(0, Math.min(next.length, index));
  next.splice(at, 0, id);
  return next;
}
