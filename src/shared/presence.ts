/**
 * Pages the launcher reports to the main process for the Discord status. Kept in sync with `Page`
 * in renderer/store.ts, except the temporary `santa` page, which is reported as `home`.
 */
export const PRESENCE_PAGES = ['home', 'instances', 'servers', 'versions', 'mods', 'resourcepacks', 'wardrobe', 'friends', 'support', 'ai', 'studio', 'plugins', 'modrinth', 'console', 'mojang', 'improvements', 'settings'] as const;
export type PresencePage = (typeof PRESENCE_PAGES)[number];
