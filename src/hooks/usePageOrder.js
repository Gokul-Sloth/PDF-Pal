import { useMemo, useReducer } from 'react';
import {
  createOrder,
  isModified,
  moveItems,
  removeItems,
  reverse,
  resetOrder,
  selectRange,
  selectByParity,
  createHistory,
  commitHistory,
  undoHistory,
  redoHistory,
  arraysEqual,
  rotatePages,
  rotationsEqual,
  countRotated,
} from '../utils/pageOrder.js';

// Page state, selection, and undo/redo history for the Organize tab. All
// changes go through the pure functions in utils/pageOrder.js.
//
// Each history step is one immutable { order, rotations } snapshot, so moving,
// removing, and rotating share a single undo stack.
//
// Selection is a Set of ORIGINAL page indices, so it survives reordering.
// Keyboard "pick up" moves are transient: they update the order on every arrow
// press but become a single undo step when the page is dropped.

/** True when two { order, rotations } snapshots describe the same document. */
export function pagesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return arraysEqual(a.order, b.order) && rotationsEqual(a.rotations, b.rotations);
}

function init(pageCount) {
  return {
    pageCount,
    history: createHistory({ order: createOrder(pageCount), rotations: {} }),
    selected: new Set(),
    anchor: null,
    pickup: null, // page snapshot while a page is picked up with the keyboard
  };
}

function pruneSelection(selected, order) {
  if (selected.size === 0) return selected;
  const present = new Set(order);
  let changed = false;
  const next = new Set();
  for (const id of selected) {
    if (present.has(id)) next.add(id);
    else changed = true;
  }
  return changed ? next : selected;
}

function commit(history, next) {
  return commitHistory(history, next, undefined, pagesEqual);
}

function withRotations(state, rotations) {
  const { present } = state.history;
  if (rotations === present.rotations) return state;
  return { ...state, history: commit(state.history, { ...present, rotations }) };
}

function withOrder(state, nextOrder) {
  const { present } = state.history;
  if (nextOrder === present.order) return state;
  const history = commit(state.history, { ...present, order: nextOrder });
  if (history === state.history) return state;
  const selected = pruneSelection(state.selected, nextOrder);
  const anchor = state.anchor !== null && nextOrder.includes(state.anchor) ? state.anchor : null;
  return { ...state, history, selected, anchor };
}

function withHistory(state, history) {
  if (history === state.history) return state;
  return { ...state, history, selected: pruneSelection(state.selected, history.present.order) };
}

function reducer(state, action) {
  const { order, rotations } = state.history.present;
  // While a page is picked up, only pickup actions and selection reads apply.
  if (state.pickup && !action.type.startsWith('pickup') && action.type !== 'load') return state;

  switch (action.type) {
    case 'load':
      return init(action.pageCount);
    case 'move':
      return withOrder(state, moveItems(order, action.positions, action.gap));
    case 'remove':
      return withOrder(state, removeItems(order, action.ids));
    case 'rotate':
      return withRotations(state, rotatePages(rotations, action.ids, action.delta));
    case 'reverse':
      return withOrder(state, reverse(order));
    case 'resetOrder':
      return withOrder(state, resetOrder(order));
    case 'undo':
      return withHistory(state, undoHistory(state.history));
    case 'redo':
      return withHistory(state, redoHistory(state.history));

    case 'pickupStart':
      return { ...state, pickup: state.history.present };
    case 'pickupMove': {
      if (!state.pickup) return state;
      const next = moveItems(order, action.positions, action.gap);
      if (next === order) return state;
      return { ...state, history: { ...state.history, present: { order: next, rotations } } };
    }
    case 'pickupEnd': {
      if (!state.pickup) return state;
      const base = { ...state.history, present: state.pickup };
      const history = action.cancel ? base : commit(base, state.history.present);
      return { ...state, pickup: null, history };
    }

    case 'toggle': {
      const selected = new Set(state.selected);
      if (selected.has(action.id)) selected.delete(action.id);
      else selected.add(action.id);
      return { ...state, selected, anchor: action.id };
    }
    case 'range': {
      const ids = selectRange(order, state.anchor, action.id);
      const selected = action.additive ? new Set(state.selected) : new Set();
      ids.forEach((id) => selected.add(id));
      return { ...state, selected, anchor: state.anchor ?? action.id };
    }
    case 'setSelection':
      return { ...state, selected: new Set(action.ids), anchor: action.anchor ?? state.anchor };
    case 'selectAll':
      return { ...state, selected: new Set(order) };
    case 'clearSelection':
      return state.selected.size === 0 ? state : { ...state, selected: new Set(), anchor: null };
    case 'parity':
      return { ...state, selected: new Set(selectByParity(order, action.parity)) };
    default:
      return state;
  }
}

export function usePageOrder() {
  const [state, dispatch] = useReducer(reducer, 0, init);

  const actions = useMemo(
    () => ({
      load: (pageCount) => dispatch({ type: 'load', pageCount }),
      move: (positions, gap) => dispatch({ type: 'move', positions, gap }),
      remove: (ids) => dispatch({ type: 'remove', ids }),
      rotate: (ids, delta) => dispatch({ type: 'rotate', ids, delta }),
      reverse: () => dispatch({ type: 'reverse' }),
      resetOrder: () => dispatch({ type: 'resetOrder' }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      pickupStart: () => dispatch({ type: 'pickupStart' }),
      pickupMove: (positions, gap) => dispatch({ type: 'pickupMove', positions, gap }),
      pickupEnd: (cancel = false) => dispatch({ type: 'pickupEnd', cancel }),
      toggle: (id) => dispatch({ type: 'toggle', id }),
      selectRangeTo: (id, additive = false) => dispatch({ type: 'range', id, additive }),
      setSelection: (ids, anchor) => dispatch({ type: 'setSelection', ids, anchor }),
      selectAll: () => dispatch({ type: 'selectAll' }),
      clearSelection: () => dispatch({ type: 'clearSelection' }),
      selectParity: (parity) => dispatch({ type: 'parity', parity }),
    }),
    [],
  );

  const pages = state.history.present;
  const { order, rotations } = pages;
  const rotatedCount = countRotated(order, rotations);
  return {
    pages,
    order,
    rotations,
    rotatedCount,
    pageCount: state.pageCount,
    selected: state.selected,
    anchor: state.anchor,
    isPickedUp: state.pickup !== null,
    canUndo: state.history.past.length > 0 && !state.pickup,
    canRedo: state.history.future.length > 0 && !state.pickup,
    modified: state.pageCount > 0 && (isModified(order, state.pageCount) || rotatedCount > 0),
    removedCount: state.pageCount - order.length,
    actions,
  };
}
