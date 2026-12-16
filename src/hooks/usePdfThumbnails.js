import { useCallback, useEffect, useRef } from 'react';

// Lazy, throttled, cached PDF.js thumbnail rendering for the Organize grid.
//
// - Only pages whose card is visible (or within ~200 px of the viewport of the
//   scroll container) are rendered, at most `maxConcurrent` at a time.
// - Thumbnails are cached by ORIGINAL page index, so reordering never triggers
//   a re-render (and rotating is a CSS transform on the card). They are stored as compressed JPEG blob URLs (not canvases);
//   when more than `maxCached` exist, the ones farthest from view are dropped
//   and their URLs revoked.
// - Every result is tagged with the document load ID it was started for and
//   discarded if the document changed in the meantime.
// - Cards subscribe to their own page through the store (useSyncExternalStore),
//   so a finished thumbnail re-renders one card, not the whole grid.

/** Thumbnail box in CSS pixels; pages are scaled to fit inside it. */
export const THUMB_BOX = { width: 180, height: 240 };

const MAX_DPR = 2;

function deviceScale() {
  return Math.min(window.devicePixelRatio || 1, MAX_DPR);
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Per-page thumbnail entries with per-page subscriptions. */
export class ThumbnailStore {
  constructor() {
    this.entries = new Map();
    this.listeners = new Map();
  }

  get = (id) => this.entries.get(id);

  has(id) {
    return this.entries.has(id);
  }

  get size() {
    return this.entries.size;
  }

  keys() {
    return this.entries.keys();
  }

  subscribe = (id, listener) => {
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(id);
    };
  };

  emit(id) {
    this.listeners.get(id)?.forEach((listener) => listener());
  }

  set(id, entry) {
    const previous = this.entries.get(id);
    if (previous?.url) URL.revokeObjectURL(previous.url);
    this.entries.set(id, entry);
    this.emit(id);
  }

  delete(id) {
    const previous = this.entries.get(id);
    if (!previous) return;
    if (previous.url) URL.revokeObjectURL(previous.url);
    this.entries.delete(id);
    this.emit(id);
  }

  /** Revokes every URL and notifies every subscribed card. */
  clear() {
    const ids = [...this.entries.keys()];
    this.entries.forEach((entry) => entry.url && URL.revokeObjectURL(entry.url));
    this.entries.clear();
    ids.forEach((id) => this.emit(id));
  }
}

/**
 * Renders one page to a JPEG blob that fits in boxWidth x boxHeight CSS px.
 * The viewport includes the page's /Rotate, so rotated pages come out upright.
 * `turn` adds the user's rotation on top (clockwise degrees).
 */
async function renderPageToBlob(page, boxWidth, boxHeight, onTask, quality, turn = 0) {
  const rotation = (page.rotate + turn) % 360;
  const dpr = deviceScale();
  const base = page.getViewport({ scale: 1, rotation });
  const scale = Math.min((boxWidth * dpr) / base.width, (boxHeight * dpr) / base.height);
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  try {
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const task = page.render({ canvasContext: context, viewport });
    onTask(task);
    await task.promise;
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    return { blob, width: canvas.width / dpr, height: canvas.height / dpr };
  } finally {
    // Release the bitmap memory right away instead of waiting for GC.
    canvas.width = 0;
    canvas.height = 0;
  }
}

function positionMap(order) {
  const map = new Map();
  if (order) order.forEach((id, pos) => map.set(id, pos));
  return map;
}

/**
 * @param {object} options
 * @param {object|null} options.pdfDoc PDF.js document proxy
 * @param {number} options.docId load ID that `pdfDoc` belongs to
 * @param {{current:number}} options.docIdRef the CURRENT load ID (owned by the caller)
 * @param {{current:HTMLElement|null}} options.scrollRootRef scroll container of the grid
 * @param {{current:number[]}} options.orderRef current page order (for eviction priority)
 */
export function usePdfThumbnails({ pdfDoc, docId, docIdRef, scrollRootRef, orderRef, maxConcurrent = 2, maxCached = 150 }) {
  const storeRef = useRef(null);
  if (!storeRef.current) storeRef.current = new ThumbnailStore();
  const store = storeRef.current;

  const engineRef = useRef({ elements: new Map(), elementIds: new WeakMap(), visible: new Set(), observer: null });
  const pdfDocRef = useRef(pdfDoc);
  pdfDocRef.current = pdfDoc;

  // Stable ref-callback target for cards: register(pageIndex, element|null).
  const register = useCallback((id, el) => {
    const engine = engineRef.current;
    const previous = engine.elements.get(id);
    if (previous && previous !== el) engine.observer?.unobserve(previous);
    if (el) {
      engine.elements.set(id, el);
      engine.elementIds.set(el, id);
      engine.observer?.observe(el);
    } else {
      if (previous) engine.observer?.unobserve(previous);
      engine.elements.delete(id);
      engine.visible.delete(id);
    }
  }, []);

  useEffect(() => {
    if (!pdfDoc) return undefined;
    const engine = engineRef.current;
    const myDocId = docId;
    let alive = true;
    const isCurrent = () => alive && docIdRef.current === myDocId;
    const inFlight = new Map(); // id -> { task }

    function nextCandidate() {
      let best;
      let bestPos = Infinity;
      const positions = positionMap(orderRef.current);
      for (const id of engine.visible) {
        if (store.has(id) || inFlight.has(id)) continue;
        const pos = positions.get(id) ?? Infinity;
        if (pos < bestPos || best === undefined) {
          best = id;
          bestPos = pos;
        }
      }
      return best;
    }

    function evict() {
      if (store.size <= maxCached) return;
      const positions = positionMap(orderRef.current);
      const visiblePositions = [...engine.visible].map((id) => positions.get(id)).filter((p) => p !== undefined);
      const lo = visiblePositions.length ? Math.min(...visiblePositions) : 0;
      const hi = visiblePositions.length ? Math.max(...visiblePositions) : 0;
      const candidates = [];
      for (const id of store.keys()) {
        if (engine.visible.has(id) || inFlight.has(id)) continue;
        const p = positions.get(id);
        // Removed pages (not in the order) go first, then the farthest from view.
        const distance = p === undefined ? Infinity : p < lo ? lo - p : p > hi ? p - hi : 0;
        candidates.push([distance, id]);
      }
      candidates.sort((a, b) => b[0] - a[0]);
      let excess = store.size - maxCached;
      for (const [, id] of candidates) {
        if (excess-- <= 0) break;
        store.delete(id);
      }
    }

    async function render(id) {
      const job = { task: null };
      inFlight.set(id, job);
      let page = null;
      try {
        page = await pdfDoc.getPage(id + 1);
        if (!isCurrent()) return;
        const result = await renderPageToBlob(page, THUMB_BOX.width, THUMB_BOX.height, (task) => { job.task = task; }, 0.8);
        if (!isCurrent() || !result.blob) return;
        store.set(id, { url: URL.createObjectURL(result.blob), width: result.width, height: result.height, docId: myDocId });
        evict();
      } catch (err) {
        if (!isCurrent() || err?.name === 'RenderingCancelledException') return;
        console.warn(`[PDF Tool] Thumbnail for page ${id + 1} could not be rendered:`, err);
        store.set(id, { error: true, docId: myDocId });
      } finally {
        try {
          page?.cleanup();
        } catch {
          // ignore: cleanup is best-effort
        }
        inFlight.delete(id);
        pump();
      }
    }

    function pump() {
      if (!isCurrent()) return;
      while (inFlight.size < maxConcurrent) {
        const id = nextCandidate();
        if (id === undefined) break;
        render(id);
      }
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = engine.elementIds.get(entry.target);
          if (id === undefined) continue;
          if (entry.isIntersecting) engine.visible.add(id);
          else engine.visible.delete(id);
        }
        pump();
      },
      { root: scrollRootRef.current || null, rootMargin: '200px 0px' },
    );
    engine.observer = observer;
    engine.elements.forEach((el) => observer.observe(el));

    return () => {
      alive = false;
      observer.disconnect();
      engine.observer = null;
      engine.visible.clear();
      inFlight.forEach((job) => {
        try {
          job.task?.cancel();
        } catch {
          // ignore: the document may already be destroyed
        }
      });
      inFlight.clear();
      store.clear();
    };
  }, [pdfDoc, docId, docIdRef, scrollRootRef, orderRef, store, maxConcurrent, maxCached]);

  /**
   * One-off larger render for the preview dialog (not cached).
   * Returns { promise, cancel }; the promise resolves to { url, width, height }
   * or null if cancelled/stale. The caller must revoke `url`.
   */
  const renderPreview = useCallback((id, boxWidth, boxHeight, turn) => {
    const doc = pdfDocRef.current;
    const myDocId = docIdRef.current;
    let cancelled = false;
    let task = null;
    const promise = (async () => {
      if (!doc) return null;
      const page = await doc.getPage(id + 1);
      if (cancelled || docIdRef.current !== myDocId) return null;
      const result = await renderPageToBlob(page, boxWidth, boxHeight, (t) => { task = t; }, 0.9, turn);
      if (cancelled || docIdRef.current !== myDocId || !result.blob) return null;
      return { url: URL.createObjectURL(result.blob), width: result.width, height: result.height };
    })();
    return {
      promise,
      cancel: () => {
        cancelled = true;
        try {
          task?.cancel();
        } catch {
          // ignore
        }
      },
    };
  }, [docIdRef]);

  return { store, register, renderPreview };
}
