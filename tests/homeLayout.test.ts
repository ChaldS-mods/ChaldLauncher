import { describe, expect, it } from 'vitest';
import { isNewDesign, isStageHome } from '../src/renderer/homeLayout';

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
