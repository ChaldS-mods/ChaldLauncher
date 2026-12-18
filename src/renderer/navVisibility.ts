/** Pages that the new home stage already exposes as tiles/panels, so the new-design sidebar does not duplicate them. */
export const HOME_DUPLICATE_PAGES = ['instances', 'mods', 'wardrobe', 'friends'] as const;

/** In the new design these items live on the home screen; the old 1.1.0 design keeps them in the sidebar. */
export function hideNavItemInNewDesign(page: string, homeStyle: 'unified' | 'stage' | undefined): boolean {
  return homeStyle !== 'stage' && (HOME_DUPLICATE_PAGES as readonly string[]).includes(page);
}
