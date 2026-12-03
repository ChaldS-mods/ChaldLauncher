import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('preload event allowlist', () => {
  const source = readFileSync('src/preload/index.ts', 'utf8');

  it('allows local server events in the sandboxed contextBridge', () => {
    const match = /const EVENT_RE = ([^;]+);/.exec(source);
    expect(match).not.toBeNull();
    const pattern = new RegExp(match![1]!.trim().replace(/^\/|\/[a-z]*$/g, ''));
    for (const channel of [
      'server:log', 'server:status', 'servers:log', 'servers:status',
      'ai:progress', 'ai:plugin', 'ai:modPlanProgress',
    ]) {
      expect(pattern.test(channel), channel).toBe(true);
    }
    expect(pattern.test('evil:log')).toBe(false);
  });
});
