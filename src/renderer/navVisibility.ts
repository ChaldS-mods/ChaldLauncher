/** Pages moved into the new home hub / panels, so the new-design sidebar does not duplicate them. */
export const HOME_HUB_PAGES = [
  'instances',
  'mods',
  'wardrobe',
  'friends',
  'versions',
  'servers',
  'resourcepacks',
  'modrinth',
  'ai',
  'support',
  'improvements',
  'console',
  'mojang',
] as const;

/** In the new design these items live on the home screen; the old 1.1.0 design keeps them in the sidebar. */
export function hideNavItemInNewDesign(page: string, homeStyle: 'unified' | 'stage' | undefined): boolean {
  return homeStyle !== 'stage' && (HOME_HUB_PAGES as readonly string[]).includes(page);
}
