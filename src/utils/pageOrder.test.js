import { describe, it, expect } from 'vitest';
import {
  HISTORY_LIMIT,
  createOrder,
  isModified,
  moveItems,
  moveItem,
  positionsOf,
  canRemove,
  removeItems,
  reverse,
  resetOrder,
  selectRange,
  selectByParity,
  pageNumbersToIds,
  focusAfterRemoval,
  stepGap,
  createHistory,
  commitHistory,
  undoHistory,
  redoHistory,
  rotatePages,
  rotationsEqual,
  countRotated,
} from './pageOrder.js';

describe('moveItems', () => {
  const order = [0, 1, 2, 3, 4];

  it('moves a single item forward into a gap', () => {
    // Drop page 0 into the gap before position 3 -> it lands after page 2.
    expect(moveItems(order, [0], 3)).toEqual([1, 2, 0, 3, 4]);
  });

  it('moves a single item backward into a gap', () => {
    expect(moveItems(order, [4], 1)).toEqual([0, 4, 1, 2, 3]);
  });

  it('moves an item to the start', () => {
    expect(moveItems(order, [3], 0)).toEqual([3, 0, 1, 2, 4]);
  });

  it('moves an item to the end', () => {
    expect(moveItems(order, [1], order.length)).toEqual([0, 2, 3, 4, 1]);
  });

  it('moves a non-contiguous block and keeps relative order', () => {
    // Selection given out of order on purpose.
    expect(moveItems(order, [3, 0], 2)).toEqual([1, 0, 3, 2, 4]);
  });

  it('moves a block to the start and to the end', () => {
    expect(moveItems(order, [2, 4], 0)).toEqual([2, 4, 0, 1, 3]);
    expect(moveItems(order, [0, 1], 5)).toEqual([2, 3, 4, 0, 1]);
  });

  it('returns the same reference for a no-op drop', () => {
    expect(moveItems(order, [2], 2)).toBe(order);
    expect(moveItems(order, [2], 3)).toBe(order);
    expect(moveItems(order, [1, 2], 1)).toBe(order);
    expect(moveItems(order, [], 3)).toBe(order);
  });

  it('clamps out-of-range gaps and ignores invalid positions', () => {
    expect(moveItems(order, [0], 99)).toEqual([1, 2, 3, 4, 0]);
    expect(moveItems(order, [4], -5)).toEqual([4, 0, 1, 2, 3]);
    expect(moveItems(order, [7, -1], 0)).toBe(order);
  });

  it('works on arbitrary arrays (file lists)', () => {
    expect(moveItems(['a', 'b', 'c'], [2], 0)).toEqual(['c', 'a', 'b']);
  });

  it('does not mutate its input', () => {
    const input = [0, 1, 2];
    moveItems(input, [0], 3);
    expect(input).toEqual([0, 1, 2]);
  });
});

describe('moveItem (final position)', () => {
  it('matches the Merge list semantics', () => {
    expect(moveItem([0, 1, 2, 3], 0, 2)).toEqual([1, 2, 0, 3]);
    expect(moveItem([0, 1, 2, 3], 3, 1)).toEqual([0, 3, 1, 2]);
    expect(moveItem([0, 1, 2, 3], 1, 1)).toEqual([0, 1, 2, 3]);
  });
});

describe('stepGap (keyboard moves)', () => {
  const order = [0, 1, 2, 3, 4, 5, 6, 7];
  it('steps one position', () => {
    expect(moveItems(order, [3], stepGap(order, [3], -1))).toEqual([0, 1, 3, 2, 4, 5, 6, 7]);
    expect(moveItems(order, [3], stepGap(order, [3], 1))).toEqual([0, 1, 2, 4, 3, 5, 6, 7]);
  });
  it('steps one row in a 4-column grid', () => {
    expect(moveItems(order, [1], stepGap(order, [1], 4))).toEqual([0, 2, 3, 4, 5, 1, 6, 7]);
    expect(moveItems(order, [5], stepGap(order, [5], -4))).toEqual([0, 5, 1, 2, 3, 4, 6, 7]);
  });
  it('moves a block one step and stops at the edges', () => {
    expect(moveItems(order, [2, 3], stepGap(order, [2, 3], 1))).toEqual([0, 1, 4, 2, 3, 5, 6, 7]);
    expect(moveItems(order, [0], stepGap(order, [0], -1))).toBe(order);
    expect(moveItems(order, [7], stepGap(order, [7], 1))).toBe(order);
  });
});

describe('removal and the last-page guard', () => {
  it('removes pages by original index', () => {
    expect(removeItems([0, 3, 1, 2], [3, 2])).toEqual([0, 1]);
  });

  it('ignores ids that are not present', () => {
    const order = [0, 1, 2];
    expect(removeItems(order, [9])).toBe(order);
    expect(removeItems(order, [9, 1])).toEqual([0, 2]);
  });

  it('refuses to remove the last remaining page', () => {
    const single = [4];
    expect(canRemove(single, [4])).toBe(false);
    expect(removeItems(single, [4])).toBe(single);
  });

  it('refuses to remove every page at once', () => {
    const order = [0, 1, 2];
    expect(canRemove(order, [0, 1, 2])).toBe(false);
    expect(removeItems(order, [2, 1, 0])).toBe(order);
    expect(canRemove(order, [0, 1])).toBe(true);
  });

  it('chooses the next card for focus, or the previous one at the end', () => {
    expect(focusAfterRemoval([0, 1, 2, 3], [1])).toBe(2);
    expect(focusAfterRemoval([0, 1, 2, 3], [3])).toBe(2);
    expect(focusAfterRemoval([0, 1, 2, 3], [1, 2])).toBe(3);
    expect(focusAfterRemoval([0, 1, 2, 3], [2, 3])).toBe(1);
  });
});

describe('reverse and reset', () => {
  it('reverses the current order', () => {
    expect(reverse([0, 3, 1])).toEqual([1, 3, 0]);
    const one = [5];
    expect(reverse(one)).toBe(one);
  });

  it('resets to original order but keeps removals', () => {
    expect(resetOrder([4, 0, 2])).toEqual([0, 2, 4]);
    const sorted = [0, 2, 4];
    expect(resetOrder(sorted)).toBe(sorted);
  });

  it('detects modifications', () => {
    expect(isModified(createOrder(3), 3)).toBe(false);
    expect(isModified([0, 2, 1], 3)).toBe(true);
    expect(isModified([0, 1], 3)).toBe(true);
  });
});

describe('selection helpers', () => {
  const order = [5, 2, 7, 0, 3];

  it('selects a range in display order, either direction', () => {
    expect(selectRange(order, 2, 0)).toEqual([2, 7, 0]);
    expect(selectRange(order, 0, 2)).toEqual([2, 7, 0]);
    expect(selectRange(order, 3, 3)).toEqual([3]);
  });

  it('falls back to the target when there is no anchor', () => {
    expect(selectRange(order, null, 7)).toEqual([7]);
    expect(selectRange(order, 99, 7)).toEqual([7]);
    expect(selectRange(order, 5, 99)).toEqual([]);
  });

  it('selects odd and even original page numbers', () => {
    // ids 0,2 -> pages 1,3 (odd); ids 5,7,3 -> pages 6,8,4 (even)
    expect(selectByParity(order, 'odd')).toEqual([2, 0]);
    expect(selectByParity(order, 'even')).toEqual([5, 7, 3]);
  });

  it('maps page numbers to present ids and finds positions', () => {
    expect(pageNumbersToIds(order, [1, 3, 2, 3])).toEqual([0, 2]);
    expect(positionsOf(order, [0, 5])).toEqual([0, 3]);
  });
});

describe('undo history', () => {
  it('undoes and redoes steps', () => {
    let h = createHistory([0, 1, 2]);
    h = commitHistory(h, [2, 1, 0]);
    h = commitHistory(h, [2, 1]);
    expect(h.present).toEqual([2, 1]);
    h = undoHistory(h);
    expect(h.present).toEqual([2, 1, 0]);
    h = undoHistory(h);
    expect(h.present).toEqual([0, 1, 2]);
    expect(undoHistory(h)).toBe(h);
    h = redoHistory(h);
    expect(h.present).toEqual([2, 1, 0]);
  });

  it('clears redo after a new change', () => {
    let h = createHistory([0, 1]);
    h = commitHistory(h, [1, 0]);
    h = undoHistory(h);
    h = commitHistory(h, [0]);
    expect(h.future).toEqual([]);
    expect(redoHistory(h)).toBe(h);
  });

  it('does not record no-op steps', () => {
    const h = createHistory([0, 1]);
    expect(commitHistory(h, [0, 1])).toBe(h);
  });

  it('keeps at least 20 steps and caps at the limit', () => {
    expect(HISTORY_LIMIT).toBeGreaterThanOrEqual(20);
    let h = createHistory([0]);
    for (let i = 1; i <= HISTORY_LIMIT + 10; i++) h = commitHistory(h, [i]);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    // The oldest steps were dropped; the newest are kept.
    expect(h.past[0]).toEqual([10]);
    let undone = 0;
    while (h.past.length) {
      h = undoHistory(h);
      undone++;
    }
    expect(undone).toBe(HISTORY_LIMIT);
    expect(h.present).toEqual([10]);
  });

  it('honours a custom limit', () => {
    let h = createHistory([0]);
    for (let i = 1; i <= 30; i++) h = commitHistory(h, [i], 20);
    expect(h.past).toHaveLength(20);
  });
});

describe('rotation', () => {
  it('turns pages right and left, wrapping at 360', () => {
    expect(rotatePages({}, [2], 90)).toEqual({ 2: 90 });
    expect(rotatePages({}, [2], -90)).toEqual({ 2: 270 });
    expect(rotatePages({ 1: 270, 2: 90 }, [1, 2], 90)).toEqual({ 2: 180 });
  });

  it('does not mutate its input and returns the same reference for a no-op', () => {
    const rotations = { 1: 90 };
    rotatePages(rotations, [1], 90);
    expect(rotations).toEqual({ 1: 90 });
    expect(rotatePages(rotations, [], 90)).toBe(rotations);
    expect(rotatePages(rotations, [1], 360)).toBe(rotations);
  });

  it('counts only rotated pages that are still in the document', () => {
    expect(countRotated([0, 2], { 1: 90, 2: 180 })).toBe(1);
  });

  it('records rotation steps in history with a custom comparison', () => {
    const start = createHistory({ 1: 90 });
    expect(commitHistory(start, { 1: 90 }, undefined, rotationsEqual)).toBe(start);
    const next = commitHistory(start, { 1: 180 }, undefined, rotationsEqual);
    expect(undoHistory(next).present).toEqual({ 1: 90 });
  });
});
