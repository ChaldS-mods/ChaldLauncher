import { describe, expect, it } from 'vitest';
import { hideNavItemInNewDesign } from '../src/renderer/navVisibility';

const movedPages = [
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
];

describe('sidebar visibility by home design', () => {
  it('hides home hub sections in the new design', () => {
    for (const page of movedPages) {
      expect(hideNavItemInNewDesign(page, 'unified')).toBe(true);
      expect(hideNavItemInNewDesign(page, undefined)).toBe(true);
    }
  });

  it('keeps all sidebar items in the old 1.1.0 design', () => {
    for (const page of movedPages) {
      expect(hideNavItemInNewDesign(page, 'stage')).toBe(false);
    }
  });

  it('never hides home, settings or developer-only sections', () => {
    for (const page of ['home', 'settings', 'studio', 'plugins']) {
      expect(hideNavItemInNewDesign(page, 'unified')).toBe(false);
      expect(hideNavItemInNewDesign(page, 'stage')).toBe(false);
    }
  });
});
