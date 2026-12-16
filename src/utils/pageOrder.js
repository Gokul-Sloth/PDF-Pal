// Pure page-order logic for the Organize tab.
//
// The working document is a plain array of ORIGINAL page indices (0-based),
// e.g. [0, 3, 1, 2]. A removed page is simply absent from the array. A "page id"
// below always means one of those original indices; a "position" is an index
// into the current array.
//
// Every function returns a new array, or the SAME array reference when nothing
// changed, so callers can cheaply skip no-op updates and undo entries.

/** Undo history depth (the spec requires at least 20). */
export const HISTORY_LIMIT = 50;

export function createOrder(pageCount) {
  return Array.from({ length: Math.max(0, pageCount | 0) }, (_, i) => i);
}

export function arraysEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when pages were moved or removed compared with the original document. */
export function isModified(order, pageCount) {
  if (order.length !== pageCount) return true;
  for (let i = 0; i < order.length; i++) if (order[i] !== i) return true;
  return false;
}

/**
 * Moves the items at `fromIndices` (positions) as one block, keeping their
 * relative order, so they land in the gap `toIndex`.
 *
 * `toIndex` is an insertion gap in the CURRENT list: 0 = before the first item,
 * list.length = after the last one. This is what a drop indicator points at.
 * Works on any array, so Merge and Images -> PDF use it for their file lists too.
 */
export function moveItems(list, fromIndices, toIndex) {
  const n = list.length;
  const from = [...new Set(fromIndices)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < n)
    .sort((a, b) => a - b);
  if (from.length === 0 || !Number.isFinite(toIndex)) return list;

  const gap = Math.max(0, Math.min(n, Math.trunc(toIndex)));
  const fromSet = new Set(from);
  const moving = from.map((i) => list[i]);
  const rest = list.filter((_, i) => !fromSet.has(i));
  const insertAt = gap - from.filter((i) => i < gap).length;
  const result = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];
  return arraysEqual(result, list) ? list : result;
}

/** Moves one item so that it ends up at position `to` (final-position semantics). */
export function moveItem(list, from, to) {
  if (from === to) return list;
  return moveItems(list, [from], to > from ? to + 1 : to);
}

/** Positions of the given page ids in `order`, ascending. Ids not present are skipped. */
export function positionsOf(order, pageIds) {
  const wanted = new Set(pageIds);
  const positions = [];
  order.forEach((id, pos) => {
    if (wanted.has(id)) positions.push(pos);
  });
  return positions;
}

/** Number of the given ids that are still in `order`. */
function countPresent(order, pageIds) {
  const present = new Set(order);
  let count = 0;
  for (const id of new Set(pageIds)) if (present.has(id)) count++;
  return count;
}

/**
 * Last-page guard: true when removing `pageIds` removes at least one page and
 * still leaves at least one page in the document.
 */
export function canRemove(order, pageIds) {
  const count = countPresent(order, pageIds);
  return count > 0 && count < order.length;
}

/**
 * Removes the given page ids. Refuses (returns `order` unchanged) when the
 * removal would leave the document empty.
 */
export function removeItems(order, pageIds) {
  if (!canRemove(order, pageIds)) return order;
  const removed = new Set(pageIds);
  return order.filter((id) => !removed.has(id));
}

export function reverse(order) {
  if (order.length < 2) return order;
  return [...order].reverse();
}

/** Back to the original page order, keeping removals. */
export function resetOrder(order) {
  const sorted = [...order].sort((a, b) => a - b);
  return arraysEqual(sorted, order) ? order : sorted;
}

// Rotations are a plain object { [pageId]: 90 | 180 | 270 }: clockwise degrees
// ADDED to whatever rotation the page already has. Upright pages have no entry.

/** Rotates the given pages by `delta` degrees (a multiple of 90; negative = left). */
export function rotatePages(rotations, pageIds, delta) {
  const next = { ...rotations };
  for (const id of new Set(pageIds)) {
    const angle = ((((next[id] || 0) + delta) % 360) + 360) % 360;
    if (angle === 0) delete next[id];
    else next[id] = angle;
  }
  return rotationsEqual(next, rotations) ? rotations : next;
}

export function rotationsEqual(a, b) {
  if (a === b) return true;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((id) => a[id] === b[id]);
}

/** Number of pages still in `order` that have been rotated. */
export function countRotated(order, rotations) {
  return order.reduce((count, id) => count + (rotations[id] ? 1 : 0), 0);
}

/**
 * Page ids between `anchor` and `target` (both page ids) in current order,
 * inclusive, in display order. Falls back to [target] if the anchor is gone.
 */
export function selectRange(order, anchor, target) {
  const to = order.indexOf(target);
  if (to === -1) return [];
  const from = anchor === null || anchor === undefined ? -1 : order.indexOf(anchor);
  if (from === -1) return [target];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** Page ids whose ORIGINAL page number is odd ('odd') or even ('even'). */
export function selectByParity(order, parity) {
  // Page number = id + 1, so odd page numbers have even ids.
  const wantEvenId = parity === 'odd';
  return order.filter((id) => (id % 2 === 0) === wantEvenId);
}

/** Converts 1-based original page numbers into the ids still present in `order`. */
export function pageNumbersToIds(order, pageNumbers) {
  const present = new Set(order);
  return [...new Set(pageNumbers)].map((n) => n - 1).filter((id) => present.has(id));
}

/**
 * Which page should receive focus after `removedIds` are removed from
 * `oldOrder`: the card that followed the first removed one, or the previous
 * card if the removed page(s) were at the end.
 */
export function focusAfterRemoval(oldOrder, removedIds) {
  const removed = new Set(removedIds);
  const firstPos = oldOrder.findIndex((id) => removed.has(id));
  const remaining = oldOrder.filter((id) => !removed.has(id));
  if (firstPos === -1 || remaining.length === 0) return remaining[0] ?? null;
  return remaining[Math.min(firstPos, remaining.length - 1)];
}

/**
 * Where a block of positions should be inserted to move it one step
 * (`delta` = -1/+1) or one grid row (`delta` = -columns/+columns).
 * Returns an insertion gap for moveItems.
 */
export function stepGap(order, positions, delta) {
  if (positions.length === 0) return null;
  const min = Math.min(...positions);
  const max = Math.max(...positions);
  const gap = delta < 0 ? min + delta : max + 1 + delta;
  return Math.max(0, Math.min(order.length, gap));
}

// ---------------------------------------------------------------------------
// Undo / redo history: { past: T[], present: T, future: T[] }. T is an order by
// default; pass `isEqual` to record other immutable snapshots.
// ---------------------------------------------------------------------------

export function createHistory(present) {
  return { past: [], present, future: [] };
}

/** Records `next` as a new step. No-op if it equals the present state. */
export function commitHistory(history, next, limit = HISTORY_LIMIT, isEqual = arraysEqual) {
  if (isEqual(next, history.present)) return history;
  const past = [...history.past, history.present];
  if (past.length > limit) past.splice(0, past.length - limit);
  return { past, present: next, future: [] };
}

export function undoHistory(history) {
  if (history.past.length === 0) return history;
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
  };
}

export function redoHistory(history) {
  if (history.future.length === 0) return history;
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
  };
}
