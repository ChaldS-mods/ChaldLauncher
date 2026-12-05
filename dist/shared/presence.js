"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRESENCE_PAGES = void 0;
/**
 * Pages the launcher reports to the main process for the Discord status. Kept in sync with `Page`
 * in renderer/store.ts, except the temporary `santa` page, which is reported as `home`.
 */
exports.PRESENCE_PAGES = ['home', 'instances', 'servers', 'versions', 'mods', 'resourcepacks', 'wardrobe', 'friends', 'support', 'ai', 'studio', 'plugins', 'modrinth', 'console', 'mojang', 'improvements', 'settings'];
//# sourceMappingURL=presence.js.map