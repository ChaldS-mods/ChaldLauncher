import { describe, expect, it } from 'vitest';
import { hideNavItemInNewDesign } from '../src/renderer/navVisibility';

describe('sidebar visibility by home design', () => {
  it('hides home duplicates in the new design', () => {
    for (const page of ['instances', 'mods', 'wardrobe', 'friends']) {
      expect(hideNavItemInNewDesign(page, 'unified')).toBe(true);
      expect(hideNavItemInNewDesign(page, undefined)).toBe(true);
    }
  });

  it('keeps all sidebar items in the old 1.1.0 design', () => {
    for (const page of ['instances', 'mods', 'wardrobe', 'friends']) {
      expect(hideNavItemInNewDesign(page, 'stage')).toBe(false);
    }
  });

  it('never hides other sections', () => {
    for (const page of ['home', 'versions', 'servers', 'settings', 'console']) {
      expect(hideNavItemInNewDesign(page, 'unified')).toBe(false);
      expect(hideNavItemInNewDesign(page, 'stage')).toBe(false);
    }
  });
});
