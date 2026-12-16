import { useCallback, useEffect, useRef, useState } from 'react';

// Shared pointer-event drag-and-drop reordering, used by every rearrangeable
// list in the app (Merge, Images -> PDF, Organize) so they all behave the same.
//
// Why pointer events instead of native HTML5 drag and drop: HTML5 DnD does not
// fire on most touch devices. Pointer events cover mouse, touch, and pen.
//
// Usage:
//   const { setContainer, draggingKey } = useSortable({ onDrop, ... });
//   <div ref={setContainer}>{items.map(i => <div data-sort-key={i.key}>...)}</div>
//
// Items are the container's direct children with a `data-sort-key` attribute,
// in display order. `onDrop(key, gap)` receives the dragged item's key and the
// insertion gap (0..items.length) in the current list; pass both to
// `moveItems()` from utils/pageOrder.js.
//
// - Mouse/pen: dragging starts after the pointer moves a few pixels, so plain
//   clicks still work.
// - Touch: dragging starts after a press-and-hold (`touchDelay`, ~250 ms);
//   moving earlier is treated as a scroll and cancels the drag.
// - While dragging, an insertion line shows the drop position, the nearest
//   scroll container (and the window) auto-scrolls near its edges, and Esc
//   cancels. The DOM is not reordered until the drop, so long lists stay smooth.

const INTERACTIVE = 'button, input, select, textarea, a, label, [data-no-drag]';
const MOUSE_SLOP = 6;
const TOUCH_SLOP = 10;
const EDGE = 56;
const MAX_SCROLL_STEP = 22;

/**
 * The container's sortable items in display order. Skips elements that
 * auto-animate has re-inserted only to play their exit animation (it gives
 * them an inline `position: absolute`); they are no longer part of the list.
 */
export function sortableItems(container) {
  if (!container) return [];
  return [...container.querySelectorAll(':scope > [data-sort-key]')].filter((el) => el.style.position !== 'absolute');
}

function scrollStep(distanceIntoEdge) {
  return Math.min(MAX_SCROLL_STEP, Math.ceil((distanceIntoEdge / EDGE) * MAX_SCROLL_STEP));
}

export function useSortable({
  onDrop,
  onDragStart,
  onDragEnd,
  getGhostLabel,
  scrollRef = null,
  disabled = false,
  axis = 'grid', // 'grid' (multi-column) or 'vertical' (single column list)
  touchDelay = 250,
  itemGap = 12, // px between items; the insertion line is centred in the gap
} = {}) {
  const [draggingKey, setDraggingKey] = useState(null);
  const optionsRef = useRef({});
  optionsRef.current = { onDrop, onDragStart, onDragEnd, getGhostLabel, scrollRef, disabled, axis, touchDelay, itemGap };

  const containerRef = useRef(null);
  const sessionRef = useRef(null);
  const suppressClickUntil = useRef(0);
  const detachRef = useRef(null);

  const finish = useCallback((drop) => {
    const s = sessionRef.current;
    if (!s) return;
    sessionRef.current = null;
    clearTimeout(s.timer);
    cancelAnimationFrame(s.raf);
    window.removeEventListener('pointermove', s.onMove, true);
    window.removeEventListener('pointerup', s.onUp, true);
    window.removeEventListener('pointercancel', s.onCancel, true);
    window.removeEventListener('keydown', s.onKey, true);
    window.removeEventListener('blur', s.onCancel);
    s.indicator?.remove();
    s.ghost?.remove();
    if (s.active) {
      document.body.style.userSelect = s.prevUserSelect;
      document.body.style.webkitUserSelect = s.prevUserSelect;
      suppressClickUntil.current = Date.now() + 400;
      setDraggingKey(null);
      const o = optionsRef.current;
      if (drop && s.target) o.onDrop?.(s.key, s.target.gap);
      o.onDragEnd?.(s.key);
    }
  }, []);

  const updateTarget = useCallback((s) => {
    const container = containerRef.current;
    if (!container) return;
    const o = optionsRef.current;
    const items = sortableItems(container);
    let bestIndex = -1;
    let bestRect = null;
    let bestDistance = Infinity;
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      const dx = s.x < r.left ? r.left - s.x : s.x > r.right ? s.x - r.right : 0;
      const dy = s.y < r.top ? r.top - s.y : s.y > r.bottom ? s.y - r.bottom : 0;
      const d = dx * dx + dy * dy;
      if (d < bestDistance) {
        bestDistance = d;
        bestIndex = i;
        bestRect = r;
        if (d === 0) break;
      }
    }
    if (bestIndex === -1) return;

    const r = bestRect;
    const after = o.axis === 'vertical' ? s.y > r.top + r.height / 2 : s.x > r.left + r.width / 2;
    s.target = { gap: bestIndex + (after ? 1 : 0) };

    // Position the insertion line (viewport coordinates; it is position: fixed).
    const half = o.itemGap / 2;
    let left, top, width, height;
    if (o.axis === 'vertical') {
      left = r.left;
      width = r.width;
      top = (after ? r.bottom + half : r.top - half) - 1.5;
      height = 3;
    } else {
      top = r.top;
      height = r.height;
      left = (after ? r.right + half : r.left - half) - 1.5;
      width = 3;
    }
    // Keep the line inside the visible part of the scroll container.
    const scrollEl = o.scrollRef?.current;
    if (scrollEl) {
      const sr = scrollEl.getBoundingClientRect();
      const clippedTop = Math.max(top, sr.top);
      const clippedBottom = Math.min(top + height, sr.bottom);
      top = clippedTop;
      height = Math.max(0, clippedBottom - clippedTop);
    }
    const st = s.indicator.style;
    st.left = `${left}px`;
    st.top = `${top}px`;
    st.width = `${width}px`;
    st.height = `${height}px`;
    st.display = height > 0 ? 'block' : 'none';
  }, []);

  const autoScroll = useCallback((s) => {
    const scrollEl = optionsRef.current.scrollRef?.current;
    let scrolled = false;
    if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight) {
      const r = scrollEl.getBoundingClientRect();
      const before = scrollEl.scrollTop;
      if (s.y < r.top + EDGE) scrollEl.scrollTop -= scrollStep(r.top + EDGE - s.y);
      else if (s.y > r.bottom - EDGE) scrollEl.scrollTop += scrollStep(s.y - (r.bottom - EDGE));
      scrolled = scrollEl.scrollTop !== before;
    }
    const beforeY = window.scrollY;
    if (s.y < EDGE) window.scrollBy(0, -scrollStep(EDGE - s.y));
    else if (s.y > window.innerHeight - EDGE) window.scrollBy(0, scrollStep(s.y - (window.innerHeight - EDGE)));
    return scrolled || window.scrollY !== beforeY;
  }, []);

  const activate = useCallback(() => {
    const s = sessionRef.current;
    if (!s || s.active) return;
    const o = optionsRef.current;
    clearTimeout(s.timer);
    s.active = true;

    s.indicator = document.createElement('div');
    s.indicator.setAttribute('aria-hidden', 'true');
    s.indicator.className = 'fixed z-50 pointer-events-none rounded-full bg-primary-600 dark:bg-primary-400';
    s.indicator.style.display = 'none';
    document.body.appendChild(s.indicator);

    const label = o.getGhostLabel?.(s.key);
    if (label) {
      s.ghost = document.createElement('div');
      s.ghost.setAttribute('aria-hidden', 'true');
      s.ghost.className =
        'fixed left-0 top-0 z-50 pointer-events-none px-3 py-1.5 rounded-lg text-xs font-semibold shadow-medium bg-white text-gray-900 border border-muted-200 dark:bg-gray-700 dark:text-white dark:border-gray-600';
      s.ghost.textContent = label;
      document.body.appendChild(s.ghost);
    }

    s.prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    document.body.style.webkitUserSelect = 'none';
    window.getSelection?.()?.removeAllRanges();

    o.onDragStart?.(s.key);
    setDraggingKey(s.key);

    let lastX = NaN;
    let lastY = NaN;
    const frame = () => {
      if (sessionRef.current !== s) return;
      const scrolled = autoScroll(s);
      if (scrolled || s.x !== lastX || s.y !== lastY) {
        lastX = s.x;
        lastY = s.y;
        updateTarget(s);
        if (s.ghost) s.ghost.style.transform = `translate3d(${s.x + 14}px, ${s.y + 14}px, 0)`;
      }
      s.raf = requestAnimationFrame(frame);
    };
    s.raf = requestAnimationFrame(frame);
  }, [autoScroll, updateTarget]);

  const handlePointerDown = useCallback((e) => {
    const o = optionsRef.current;
    const container = containerRef.current;
    if (o.disabled || sessionRef.current || !container) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // modifier clicks are for selection
    if (e.target.closest(INTERACTIVE)) return;
    const item = e.target.closest('[data-sort-key]');
    if (!item || item.parentElement !== container) return;

    const s = {
      key: item.dataset.sortKey,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      timer: 0,
      raf: 0,
      target: null,
    };
    s.onMove = (ev) => {
      if (ev.pointerId !== s.pointerId) return;
      s.x = ev.clientX;
      s.y = ev.clientY;
      if (!s.active) {
        const distance = Math.hypot(s.x - s.startX, s.y - s.startY);
        if (s.pointerType === 'touch') {
          if (distance > TOUCH_SLOP) finish(false); // it's a scroll, not a drag
        } else if (distance > MOUSE_SLOP) {
          activate();
        }
      }
    };
    s.onUp = (ev) => {
      if (ev.pointerId !== s.pointerId) return;
      if (s.active) updateTarget(s);
      finish(true);
    };
    s.onCancel = () => finish(false);
    s.onKey = (ev) => {
      if (ev.key === 'Escape' && s.active) {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      }
    };
    sessionRef.current = s;
    window.addEventListener('pointermove', s.onMove, true);
    window.addEventListener('pointerup', s.onUp, true);
    window.addEventListener('pointercancel', s.onCancel, true);
    window.addEventListener('keydown', s.onKey, true);
    window.addEventListener('blur', s.onCancel);
    if (e.pointerType === 'touch') s.timer = setTimeout(activate, o.touchDelay);
  }, [activate, finish, updateTarget]);

  // Callback ref: attaches native listeners when the list mounts.
  const setContainer = useCallback((el) => {
    detachRef.current?.();
    detachRef.current = null;
    containerRef.current = el;
    if (!el) return;

    // Must be non-passive and registered before the touch starts: once a touch
    // drag is active, cancelling touchmove stops the page from scrolling.
    const onTouchMove = (ev) => {
      if (sessionRef.current?.active) ev.preventDefault();
    };
    // Long-press opens a context menu on Android; suppress it for drags.
    const onContextMenu = (ev) => {
      const s = sessionRef.current;
      if (s && (s.active || s.pointerType === 'touch')) ev.preventDefault();
    };
    // The click that follows a drop must not toggle or open anything.
    const onClickCapture = (ev) => {
      if (Date.now() < suppressClickUntil.current) {
        ev.stopPropagation();
        ev.preventDefault();
      }
    };
    el.addEventListener('pointerdown', handlePointerDown);
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('click', onClickCapture, true);
    el.addEventListener('dblclick', onClickCapture, true);
    detachRef.current = () => {
      el.removeEventListener('pointerdown', handlePointerDown);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('click', onClickCapture, true);
      el.removeEventListener('dblclick', onClickCapture, true);
    };
  }, [handlePointerDown]);

  // Abort an in-progress drag when the list becomes disabled (e.g. saving).
  useEffect(() => {
    if (disabled) finish(false);
  }, [disabled, finish]);

  // Listeners are detached by the callback ref (called with null on unmount).
  // Detaching here too would break StrictMode, which re-runs effects but not refs.
  useEffect(() => () => finish(false), [finish]);

  const cancel = useCallback(() => finish(false), [finish]);

  return { setContainer, containerRef, draggingKey, cancel };
}
