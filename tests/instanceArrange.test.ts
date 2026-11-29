import { describe, expect, it } from 'vitest';
import { arrangementAfterMove, arrangementAfterPin, type Arrangement } from '../src/shared/instanceArrange';

const base = (): Arrangement => ({
  ids: ['alpha', 'beta', 'gamma', 'delta'],
  pinnedIds: ['beta'],
});

describe('instances menu arrangement', () => {
  it('pinning moves an instance to the top of the pinned group', () => {
    const r = arrangementAfterPin(base(), 'gamma', true);
    expect(r.ids).toEqual(['gamma', 'alpha', 'beta', 'delta']);
    expect(r.pinnedIds).toEqual(['beta', 'gamma']);
  });

  it('unpinning moves an instance above the first unpinned one', () => {
    const r = arrangementAfterPin(base(), 'beta', false);
    expect(r.ids).toEqual(['beta', 'alpha', 'gamma', 'delta']);
    expect(r.pinnedIds).toEqual([]);
  });

  it('pinning with no pinned instances puts it first', () => {
    const r = arrangementAfterPin({ ids: ['a', 'b'], pinnedIds: [] }, 'b', true);
    expect(r).toEqual({ ids: ['b', 'a'], pinnedIds: ['b'] });
  });

  it('moves a card before or after another one', () => {
    expect(arrangementAfterMove(base(), 'delta', 'beta', false)?.ids).toEqual(['alpha', 'delta', 'beta', 'gamma']);
    expect(arrangementAfterMove(base(), 'delta', 'beta', true)?.ids).toEqual(['alpha', 'beta', 'delta', 'gamma']);
  });

  it('dragging across the group boundary changes the pin flag', () => {
    const intoPinned = arrangementAfterMove(base(), 'gamma', 'beta', true)!;
    expect(intoPinned.ids).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    expect(intoPinned.pinnedIds).toEqual(['beta', 'gamma']);

    const outOfPinned = arrangementAfterMove(base(), 'beta', 'gamma', true)!;
    expect(outOfPinned.ids).toEqual(['alpha', 'gamma', 'beta', 'delta']);
    expect(outOfPinned.pinnedIds).toEqual([]);
  });

  it('keeps pinned and unpinned groups intact when moving inside one group', () => {
    const r = arrangementAfterMove(base(), 'alpha', 'gamma', true)!;
    expect(r).toEqual({ ids: ['beta', 'gamma', 'alpha', 'delta'], pinnedIds: ['beta'] });
  });

  it('ignores invalid moves', () => {
    expect(arrangementAfterMove(base(), 'alpha', 'alpha', false)).toBeNull();
    expect(arrangementAfterMove(base(), 'missing', 'alpha', false)).toBeNull();
  });

  it('does not mutate the input', () => {
    const a = base();
    arrangementAfterPin(a, 'gamma', true);
    arrangementAfterMove(a, 'delta', 'alpha', false);
    expect(a).toEqual(base());
  });
});
