import { describe, expect, it } from 'vitest';
import { isNewDesign, isStageHome } from '../src/renderer/homeLayout';
import {
  DEFAULT_HOME_BOTTOM_TILES,
  DEFAULT_HOME_RAIL_TILES,
  DEFAULT_HOME_SIDE_ORDER,
  moveHomeSide,
  moveHomeTile,
  normalizeHomeSideOrder,
  normalizeHomeTileLayout,
} from '../src/shared/home';

describe('home layout', () => {
  it('treats only the unified home as the immersive stage', () => {
    expect(isStageHome('home', null, 'unified')).toBe(true);
    expect(isStageHome('home', null, undefined)).toBe(true);
  });

  it('keeps the normal sidebar and page padding for the old 1.1.0 design', () => {
    expect(isStageHome('home', null, 'stage')).toBe(false);
  });

  it('does not apply the stage layout to other pages or plugin pages', () => {
    expect(isStageHome('instances', null, 'unified')).toBe(false);
    expect(isStageHome('home', 'plugin:demo:page', 'unified')).toBe(false);
  });

  it('hides the app sidebar everywhere in the new design', () => {
    expect(isNewDesign('unified')).toBe(true);
    expect(isNewDesign(undefined)).toBe(true);
  });

  it('keeps the classic sidebar in the old 1.1.0 design', () => {
    expect(isNewDesign('stage')).toBe(false);
  });
});

describe('home tile and card layout', () => {
  it('falls back to the default zones for missing settings', () => {
    const layout = normalizeHomeTileLayout(undefined, undefined);
    expect(layout.rail).toEqual(DEFAULT_HOME_RAIL_TILES);
    expect(layout.bottom).toEqual(DEFAULT_HOME_BOTTOM_TILES);
    expect(normalizeHomeSideOrder(undefined)).toEqual(DEFAULT_HOME_SIDE_ORDER);
  });

  it('keeps every tile exactly once and restores missing ones', () => {
    const layout = normalizeHomeTileLayout(['wardrobe', 'wardrobe', 'ai'], ['support', 'ai']);
    expect(layout.rail).toEqual(['wardrobe', 'ai', 'friends', 'mods']);
    expect(layout.bottom).toEqual(['support', 'modrinth']);
    expect([...layout.rail, ...layout.bottom].sort()).toEqual(
      ['ai', 'friends', 'modrinth', 'mods', 'support', 'wardrobe'],
    );
  });

  it('moves a tile between the rail and the bottom row', () => {
    const moved = moveHomeTile({ rail: ['wardrobe', 'friends'], bottom: ['mods'] }, 'wardrobe', 'bottom', 0);
    expect(moved.rail).toEqual(['friends']);
    expect(moved.bottom).toEqual(['wardrobe', 'mods']);
  });

  it('reorders tiles within a zone', () => {
    const moved = moveHomeTile({ rail: ['wardrobe', 'friends', 'mods'], bottom: [] }, 'friends', 'rail', 2);
    expect(moved.rail).toEqual(['wardrobe', 'mods', 'friends']);
  });

  it('normalizes and reorders the right-column cards', () => {
    expect(normalizeHomeSideOrder(['status', 'status', 'recent'])).toEqual(['status', 'recent', 'sections']);
    expect(moveHomeSide(['recent', 'sections', 'status'], 'status', 0)).toEqual(['status', 'recent', 'sections']);
    expect(moveHomeSide(['recent', 'sections', 'status'], 'recent', 2)).toEqual(['sections', 'status', 'recent']);
  });
});
