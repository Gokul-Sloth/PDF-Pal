import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import PageThumbnail from './PageThumbnail.jsx';
import Dropzone, { DropOverlay } from './Dropzone.jsx';
import { RotateLeftIcon, RotateRightIcon } from './Icons.jsx';
import { pagesEqual, usePageOrder } from '../hooks/usePageOrder.js';
import { usePdfThumbnails } from '../hooks/usePdfThumbnails.js';
import { useSortable, sortableItems } from '../hooks/useSortable.js';
import { pdfjsLib, isWorkerLoadError } from '../lib/pdfjs.js';
import {
  MAX_ORGANIZE_PAGES,
  ENCRYPTED_MESSAGE,
  UNREADABLE_MESSAGE,
  OrganizeError,
  inspectPdf,
  isEncryptionError,
  organizePdf,
  getOrganizedFilename,
} from '../lib/organize-pdf.js';
import { canRemove, focusAfterRemoval, moveItems, pageNumbersToIds, positionsOf, stepGap } from '../utils/pageOrder.js';
import { parsePageRangeList } from '../utils/pageRange.js';
import { isPDF, isFileTooLarge } from '../utils/fileUtils.js';
import { handleError } from '../utils/errorHandler.js';

const WORKER_MESSAGE =
  'The PDF preview engine (PDF.js worker) could not be loaded. Check your internet connection or network policy, then try again.';
const LIMITATION_NOTE = 'Bookmarks, form fields, and links that point to removed pages are not kept.';
const UNDO_NOTICE_MS = 6000;
/** Above this many cards, list animations are turned off to keep the grid smooth. */
const ANIMATION_CARD_LIMIT = 400;

const toolbarButton = 'btn btn-secondary btn-sm';

function isTextField(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return undefined;
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

/** Number of grid columns, read from the rendered layout. */
function columnCount(grid) {
  const cards = sortableItems(grid);
  if (cards.length === 0) return 1;
  const top = cards[0].offsetTop;
  let count = 0;
  for (const card of cards) {
    if (card.offsetTop !== top) break;
    count++;
  }
  return Math.max(1, count);
}

function describeMove(ids, newOrder) {
  const total = newOrder.length;
  if (ids.length === 1) return `Page ${ids[0] + 1} moved to position ${newOrder.indexOf(ids[0]) + 1} of ${total}.`;
  const positions = positionsOf(newOrder, ids);
  return `${ids.length} pages moved to positions ${positions[0] + 1} to ${positions[positions.length - 1] + 1} of ${total}.`;
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function PreviewDialog({ pageIndex, position, total, rotation, renderPreview, onClose }) {
  const [image, setImage] = useState(null);
  const [failed, setFailed] = useState(false);
  const closeRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    let live = true;
    let url = null;
    setImage(null);
    setFailed(false);
    const boxWidth = Math.max(200, Math.min(window.innerWidth - 64, 1000));
    const boxHeight = Math.max(200, window.innerHeight - 200);
    const job = renderPreview(pageIndex, boxWidth, boxHeight, rotation);
    job.promise
      .then((result) => {
        if (!result) return;
        if (!live) {
          URL.revokeObjectURL(result.url);
          return;
        }
        url = result.url;
        setImage(result);
      })
      .catch((err) => {
        if (live && err?.name !== 'RenderingCancelledException') {
          console.warn('[PDF Tool] Preview failed:', err);
          setFailed(true);
        }
      });
    return () => {
      live = false;
      job.cancel();
      if (url) URL.revokeObjectURL(url);
    };
  }, [pageIndex, rotation, renderPreview]);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      // The close button is the only control: keep focus inside the dialog.
      e.preventDefault();
      closeRef.current?.focus();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-full max-w-full flex-col popover p-4"
      >
        <div className="mb-3 flex items-center justify-between gap-4">
          <h4 id={titleId} className="text-sm font-semibold text-ink">
            Original page {pageIndex + 1} <span className="font-normal text-secondary">· position {position + 1} of {total}</span>
          </h4>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="icon-btn icon-btn-plain"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="flex min-h-[200px] min-w-[200px] items-center justify-center overflow-auto">
          {image ? (
            <img
              src={image.url}
              alt={`Preview of original page ${pageIndex + 1}`}
              width={Math.round(image.width)}
              height={Math.round(image.height)}
              className="block max-w-full bg-white shadow-soft"
            />
          ) : failed ? (
            <p className="text-sm text-secondary">This page could not be previewed.</p>
          ) : (
            <p className="animate-pulse text-sm text-secondary motion-reduce:animate-none">Rendering preview...</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function OrganizePages({ showTerminalOutput = false, showProgressBar = true, onDirtyChange }) {
  const instructionsId = useId();
  const removeInputId = useId();

  // 'empty' | 'loading' | 'ready' | 'saving' | 'done' | 'error'
  const [phase, setPhase] = useState('empty');
  const [fileInfo, setFileInfo] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [docId, setDocId] = useState(0);
  const [pageSizes, setPageSizes] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [download, setDownload] = useState(null);
  const [progressInfo, setProgressInfo] = useState({ current: 0, total: 0 });
  const [terminalData, setTerminalData] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [activePage, setActivePage] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [undoNotice, setUndoNotice] = useState(null);
  const [removeText, setRemoveText] = useState('');
  const [removeError, setRemoveError] = useState('');
  const [preview, setPreview] = useState(null);
  const [dragIds, setDragIds] = useState(null);

  const po = usePageOrder();
  const { pages, order, rotations, selected, actions } = po;

  // Each document load gets an ID; work started for an older ID is discarded.
  const loadIdRef = useRef(0);
  const loadingTaskRef = useRef(null);
  const pdfDocRef = useRef(null);
  // The ORIGINAL file bytes, kept only for the pdf-lib output (see loadFile).
  const sourceBytesRef = useRef(null);
  const downloadRef = useRef(null);
  const fileInputRef = useRef(null);
  const scrollRef = useRef(null);
  const orderRef = useRef(order);
  orderRef.current = order;
  const lastSavedPagesRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const pickupIdsRef = useRef(null);
  const undoTimerRef = useRef(0);
  const tapRef = useRef({ id: null, time: 0, downTime: 0, x: 0, y: 0, type: 'mouse' });
  const downloadLinkRef = useRef(null);

  const reducedMotion = usePrefersReducedMotion();
  const [gridAnimationRef, setGridAnimation] = useAutoAnimate();
  useEffect(() => {
    setGridAnimation(!reducedMotion && order.length <= ANIMATION_CARD_LIMIT);
  }, [reducedMotion, order.length, setGridAnimation]);

  const { store, register, renderPreview } = usePdfThumbnails({
    pdfDoc,
    docId,
    docIdRef: loadIdRef,
    scrollRootRef: scrollRef,
    orderRef,
  });

  const locked = phase !== 'ready';
  const total = order.length;
  const selectedInOrder = useMemo(() => order.filter((id) => selected.has(id)), [order, selected]);
  const selectedCount = selectedInOrder.length;
  const unsaved = po.modified && !pagesEqual(pages, lastSavedPagesRef.current);
  const canDownload = phase === 'ready' && po.modified;
  const canRemoveSelected = selectedCount > 0 && canRemove(order, selectedInOrder);
  const allSelected = total > 0 && selectedCount === total;

  useEffect(() => {
    onDirtyChange?.(unsaved || phase !== 'empty');
  }, [unsaved, phase, onDirtyChange]);

  const announce = useCallback((message) => {
    // Re-announce identical text by toggling a trailing no-break space.
    setAnnouncement((previous) => (previous === message ? `${message} ` : message));
  }, []);

  const focusPage = useCallback((id) => {
    pendingFocusRef.current = id;
    setActivePage(id);
  }, []);

  // Move focus after React has committed the new order. Reordering keyed
  // children can move the focused node in the DOM, which drops focus.
  useLayoutEffect(() => {
    const id = pendingFocusRef.current;
    if (id === null) return;
    pendingFocusRef.current = null;
    const el = scrollRef.current?.querySelector(`[data-sort-key="${id}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  // Keep the roving tab stop on a page that exists.
  useEffect(() => {
    if (order.length && !order.includes(activePage)) setActivePage(order[0]);
  }, [order, activePage]);

  // ------------------------------------------------------------------ lifecycle

  const revokeDownload = useCallback(() => {
    if (downloadRef.current) URL.revokeObjectURL(downloadRef.current.url);
    downloadRef.current = null;
    setDownload(null);
  }, []);

  /** Invalidates in-flight work and destroys the PDF.js document and worker. */
  const releaseDocument = useCallback(() => {
    loadIdRef.current += 1;
    const task = loadingTaskRef.current;
    const doc = pdfDocRef.current;
    loadingTaskRef.current = null;
    pdfDocRef.current = null;
    sourceBytesRef.current = null;
    // Destroying the loading task also destroys its document and worker.
    if (task) task.destroy().catch(() => {});
    else if (doc) doc.destroy().catch(() => {});
  }, []);

  const resetAll = useCallback(() => {
    releaseDocument();
    revokeDownload();
    clearTimeout(undoTimerRef.current);
    pickupIdsRef.current = null;
    lastSavedPagesRef.current = null;
    actions.load(0);
    setPdfDoc(null);
    setPageSizes([]);
    setFileInfo(null);
    setLoadError('');
    setSaveError('');
    setUndoNotice(null);
    setRemoveText('');
    setRemoveError('');
    setPreview(null);
    setSelectMode(false);
    setDragIds(null);
    setTerminalData('');
    setProgressInfo({ current: 0, total: 0 });
    setPhase('empty');
  }, [actions, releaseDocument, revokeDownload]);

  // Full cleanup on unmount (tab switch): worker, cache, URLs, renders.
  useEffect(() => () => {
    releaseDocument();
    if (downloadRef.current) URL.revokeObjectURL(downloadRef.current.url);
    downloadRef.current = null;
    clearTimeout(undoTimerRef.current);
  }, [releaseDocument]);

  const confirmDiscard = useCallback(
    (question) => !unsaved || window.confirm(question),
    [unsaved],
  );

  const loadFile = useCallback(async (file) => {
    if (!file) return;
    if (phase === 'saving') return;
    if (isFileTooLarge(file)) {
      alert(`File ${file.name} is too large (max 200MB limit).`);
      return;
    }
    if (!(await isPDF(file))) {
      alert(`File ${file.name} appears to be corrupted or not a valid PDF.`);
      return;
    }
    if ((phase === 'ready' || phase === 'done') && !confirmDiscard('Replace the current PDF? Your page changes will be lost.')) {
      return;
    }

    resetAll();
    const loadId = loadIdRef.current;
    const isStale = () => loadIdRef.current !== loadId;
    setFileInfo({ name: file.name, size: file.size });
    setPhase('loading');

    try {
      const buffer = await file.arrayBuffer();
      if (isStale()) return;
      const sourceBytes = new Uint8Array(buffer);

      const info = await inspectPdf(sourceBytes);
      if (isStale()) return;
      if (info.pageCount > MAX_ORGANIZE_PAGES) {
        throw new OrganizeError(
          'too-many-pages',
          `This PDF has ${info.pageCount.toLocaleString()} pages. Organize supports up to ${MAX_ORGANIZE_PAGES.toLocaleString()} pages per document.`,
        );
      }

      // PDF.js gets its OWN copy of the bytes. getDocument() transfers the
      // buffer to its worker, which detaches (empties) it on this thread. If
      // PDF.js received sourceBytes, the bytes pdf-lib needs to build the
      // output would be gone. The original stays untouched in sourceBytesRef.
      const task = pdfjsLib.getDocument({ data: sourceBytes.slice() });
      loadingTaskRef.current = task;
      let doc;
      try {
        doc = await task.promise;
      } catch (err) {
        if (isEncryptionError(err)) throw new OrganizeError('encrypted', ENCRYPTED_MESSAGE, err);
        if (isWorkerLoadError(err)) throw new OrganizeError('worker', WORKER_MESSAGE, err);
        throw new OrganizeError('unreadable', UNREADABLE_MESSAGE, err);
      }
      if (isStale()) {
        doc.destroy().catch(() => {});
        return;
      }

      pdfDocRef.current = doc;
      sourceBytesRef.current = sourceBytes;
      actions.load(info.pageCount);
      setPageSizes(info.pageSizes);
      setDocId(loadId);
      setPdfDoc(doc);
      setActivePage(0);
      setPhase('ready');
      announce(`${file.name} loaded with ${info.pageCount} page${info.pageCount === 1 ? '' : 's'}.`);
    } catch (err) {
      if (isStale()) return;
      releaseDocument();
      setPdfDoc(null);
      setLoadError(handleError(err, 'Could not open PDF'));
      setPhase('error');
    }
  }, [phase, confirmDiscard, resetAll, releaseDocument, actions, announce]);

  const acceptFiles = useCallback((fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    if (files.length > 1) {
      alert('Organize works on one PDF at a time. Please choose a single file.');
      return;
    }
    if (files[0].type !== 'application/pdf') {
      alert('Only PDF files are accepted for this operation.');
      return;
    }
    loadFile(files[0]);
  }, [loadFile]);

  const onFileInputChange = (event) => {
    acceptFiles(event.target.files);
    event.target.value = null; // allow re-selecting the same file
  };

  const startOver = () => {
    if (!confirmDiscard('Close this PDF? Your page changes will be lost.')) return;
    resetAll();
  };

  // --------------------------------------------------------------- page actions

  const showUndoNotice = useCallback((message) => {
    clearTimeout(undoTimerRef.current);
    setUndoNotice({ message, key: Date.now() });
    undoTimerRef.current = setTimeout(() => setUndoNotice(null), UNDO_NOTICE_MS);
  }, []);

  const removePages = useCallback((ids) => {
    const current = orderRef.current;
    const present = pageNumbersToIds(current, ids.map((id) => id + 1));
    if (present.length === 0) return false;
    if (!canRemove(current, present)) {
      announce('At least one page must remain.');
      return false;
    }
    const nextFocus = focusAfterRemoval(current, present);
    actions.remove(present);
    const message = present.length === 1 ? `Page ${present[0] + 1} removed` : `${present.length} pages removed`;
    const remaining = current.length - present.length;
    showUndoNotice(message);
    announce(`${message}. ${remaining} page${remaining === 1 ? '' : 's'} left.`);
    if (nextFocus !== null) focusPage(nextFocus);
    return true;
  }, [actions, announce, focusPage, showUndoNotice]);

  const undo = useCallback(() => {
    if (!po.canUndo) return;
    actions.undo();
    setUndoNotice(null);
    announce('Undone.');
  }, [po.canUndo, actions, announce]);

  const redo = useCallback(() => {
    if (!po.canRedo) return;
    actions.redo();
    announce('Redone.');
  }, [po.canRedo, actions, announce]);

  /** Rotates the given pages by a quarter turn: 90 = right, -90 = left. */
  const rotate = (ids, delta) => {
    if (ids.length === 0) return;
    actions.rotate(ids, delta);
    const subject = ids.length === 1 ? `Page ${ids[0] + 1}` : `${ids.length} pages`;
    announce(`${subject} rotated ${delta > 0 ? 'right' : 'left'}.`);
  };

  const onReverse = () => {
    actions.reverse();
    announce('Page order reversed.');
  };

  const onResetOrder = () => {
    actions.resetOrder();
    announce('Original page order restored. Removed pages stay removed.');
  };

  const onRemoveSelected = () => {
    if (!canRemoveSelected) return;
    removePages(selectedInOrder);
  };

  const onRemoveByText = (e) => {
    e.preventDefault();
    const { pages, error } = parsePageRangeList(removeText, po.pageCount);
    if (error) {
      setRemoveError(error);
      return;
    }
    const ids = pageNumbersToIds(order, pages);
    if (ids.length === 0) {
      setRemoveError('Those pages have already been removed.');
      return;
    }
    if (!canRemove(order, ids)) {
      setRemoveError('At least one page must remain, so not every page can be removed.');
      return;
    }
    setRemoveError('');
    setRemoveText('');
    removePages(ids);
  };

  const openPreview = useCallback((id) => {
    setPreview({ id });
  }, []);

  const closePreview = useCallback(() => {
    setPreview((current) => {
      if (current) pendingFocusRef.current = current.id;
      return null;
    });
  }, []);

  // ----------------------------------------------------------- pointer dragging

  const sortable = useSortable({
    scrollRef,
    disabled: locked || po.isPickedUp,
    axis: 'grid',
    itemGap: 12,
    onDragStart: (key) => {
      const id = Number(key);
      const current = orderRef.current;
      // Dragging a selected page moves the whole selection as a block.
      const ids = selected.has(id) && selected.size > 1 ? current.filter((x) => selected.has(x)) : [id];
      setDragIds(ids);
      setActivePage(id);
    },
    onDrop: (key, gap) => {
      const id = Number(key);
      const current = orderRef.current;
      const ids = selected.has(id) && selected.size > 1 ? current.filter((x) => selected.has(x)) : [id];
      const positions = positionsOf(current, ids);
      const next = moveItems(current, positions, gap);
      if (next !== current) {
        actions.move(positions, gap);
        announce(describeMove(ids, next));
      }
      focusPage(id);
    },
    onDragEnd: () => setDragIds(null),
    getGhostLabel: (key) => {
      const id = Number(key);
      return selected.has(id) && selected.size > 1 ? `${selected.size} pages` : `Page ${id + 1}`;
    },
  });

  const setGridRef = useCallback((el) => {
    gridAnimationRef(el);
    sortable.setContainer(el);
  }, [gridAnimationRef, sortable.setContainer]); // eslint-disable-line react-hooks/exhaustive-deps

  const dragSet = useMemo(() => new Set(dragIds || []), [dragIds]);
  const pickupSet = po.isPickedUp ? new Set(pickupIdsRef.current || []) : null;

  // --------------------------------------------------------- keyboard handling

  const dropPickup = useCallback((cancel) => {
    const ids = pickupIdsRef.current;
    if (!ids) return;
    pickupIdsRef.current = null;
    actions.pickupEnd(cancel);
    const lead = ids[0];
    if (cancel) {
      announce(`Move cancelled. ${ids.length === 1 ? `Page ${lead + 1} is` : `${ids.length} pages are`} back where ${ids.length === 1 ? 'it was' : 'they were'}.`);
    } else {
      const current = orderRef.current;
      announce(`Dropped. ${describeMove(ids, current)}`);
    }
    focusPage(lead);
  }, [actions, announce, focusPage]);

  const onGridKeyDown = (e) => {
    if (locked) return;
    const card = e.target.closest('[data-sort-key]');
    if (!card) return;
    const id = Number(card.dataset.sortKey);
    const current = orderRef.current;
    const pos = current.indexOf(id);
    const mod = e.ctrlKey || e.metaKey;
    const arrowDelta = () => {
      const cols = columnCount(sortable.containerRef.current);
      return { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
    };

    if (po.isPickedUp) {
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const ids = pickupIdsRef.current || [id];
        const positions = positionsOf(current, ids);
        const gap = stepGap(current, positions, arrowDelta());
        const next = moveItems(current, positions, gap);
        if (next !== current) {
          actions.pickupMove(positions, gap);
          announce(describeMove(ids, next));
        } else {
          announce(ids.length === 1 ? `Page ${id + 1} is already at position ${pos + 1}.` : 'The pages cannot move further.');
        }
        focusPage(id);
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        dropPickup(false);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dropPickup(true);
      } else if (e.key === 'Tab') {
        dropPickup(false);
      } else {
        e.preventDefault();
      }
      return;
    }

    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const target = current[Math.max(0, Math.min(current.length - 1, pos + arrowDelta()))];
      if (e.shiftKey) {
        if (po.anchor === null) actions.setSelection([...selected, id], id);
        actions.selectRangeTo(target, true);
      }
      focusPage(target);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focusPage(e.key === 'Home' ? current[0] : current[current.length - 1]);
    } else if (e.key === ' ' && mod) {
      e.preventDefault();
      actions.toggle(id);
    } else if (e.key === ' ') {
      e.preventDefault();
      const ids = selected.has(id) && selected.size > 1 ? current.filter((x) => selected.has(x)) : [id];
      pickupIdsRef.current = ids;
      actions.pickupStart();
      announce(
        `Picked up ${ids.length === 1 ? `page ${id + 1}, position ${pos + 1} of ${current.length}` : `${ids.length} pages`}. ` +
          'Use the arrow keys to move, Space or Enter to drop, Escape to cancel.',
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openPreview(id);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (!removePages([id])) announce("The last remaining page can't be removed.");
    } else if ((e.key === 'x' || e.key === 'X') && !mod) {
      e.preventDefault();
      actions.toggle(id);
    } else if ((e.key === 'r' || e.key === 'R') && !mod) {
      e.preventDefault();
      // Like picking up: a selected page brings the whole selection along.
      rotate(selected.has(id) ? selectedInOrder : [id], e.shiftKey ? -90 : 90);
    } else if ((e.key === 'a' || e.key === 'A') && mod) {
      e.preventDefault();
      actions.selectAll();
      announce(`All ${current.length} pages selected.`);
    } else if (e.key === 'Escape' && selected.size > 0) {
      e.preventDefault();
      actions.clearSelection();
      announce('Selection cleared.');
    }
  };

  // Drop a keyboard pick-up if focus leaves the grid (checked after React has
  // re-focused the moved card, since moving a node can blur it briefly).
  const onGridBlur = () => {
    if (!po.isPickedUp) return;
    setTimeout(() => {
      if (pickupIdsRef.current && !scrollRef.current?.contains(document.activeElement)) dropPickup(false);
    }, 0);
  };

  // Undo/redo shortcuts: only while this tab is mounted, nothing is locked,
  // and focus is not in a text field.
  const shortcutRef = useRef(null);
  shortcutRef.current = { undo, redo, locked, preview, pickedUp: po.isPickedUp };
  useEffect(() => {
    const onKeyDown = (e) => {
      const s = shortcutRef.current;
      if (s.locked || s.preview || s.pickedUp || isTextField(e.target)) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        s.undo();
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        s.redo();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // ------------------------------------------------------ pointer click handling

  const onGridClick = (e) => {
    if (locked) return;
    const card = e.target.closest('[data-sort-key]');
    if (!card) return;
    const id = Number(card.dataset.sortKey);
    const action = e.target.closest('[data-action]')?.dataset.action;
    const additive = e.ctrlKey || e.metaKey;
    if (action === 'remove') {
      removePages([id]);
      return;
    }
    if (action === 'rotate') {
      rotate([id], 90);
      focusPage(id);
      return;
    }
    if (action === 'toggle' || (selectMode && !e.shiftKey)) {
      if (e.shiftKey) actions.selectRangeTo(id, true);
      else actions.toggle(id);
      setActivePage(id);
      return;
    }
    if (e.shiftKey) {
      actions.selectRangeTo(id, additive || selectMode);
    } else if (additive) {
      actions.toggle(id);
    }
    setActivePage(id);
  };

  const onGridPointerDown = (e) => {
    tapRef.current.downTime = e.timeStamp;
    tapRef.current.x = e.clientX;
    tapRef.current.y = e.clientY;
    tapRef.current.type = e.pointerType;
  };

  // Double-tap opens the preview on touch screens (dblclick is unreliable there).
  const onGridPointerUp = (e) => {
    if (locked || e.pointerType !== 'touch' || selectMode) return;
    const card = e.target.closest('[data-sort-key]');
    if (!card || e.target.closest('[data-action]')) return;
    const t = tapRef.current;
    const isTap = e.timeStamp - t.downTime < 250 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10;
    if (!isTap) return;
    const id = Number(card.dataset.sortKey);
    if (t.id === id && e.timeStamp - t.time < 350) {
      t.id = null;
      openPreview(id);
    } else {
      t.id = id;
      t.time = e.timeStamp;
    }
  };

  const onGridDoubleClick = (e) => {
    if (locked || tapRef.current.type === 'touch') return;
    const card = e.target.closest('[data-sort-key]');
    if (!card || e.target.closest('[data-action]')) return;
    openPreview(Number(card.dataset.sortKey));
  };

  // ------------------------------------------------------------------ saving

  const save = async () => {
    if (!canDownload || !sourceBytesRef.current) return;
    const loadId = loadIdRef.current;
    const snapshot = pages;
    setSaveError('');
    setTerminalData('');
    setProgressInfo({ current: 0, total: snapshot.order.length });
    setPhase('saving');
    try {
      const bytes = await organizePdf(sourceBytesRef.current, snapshot.order, {
        rotations: snapshot.rotations,
        onProgress: (current, count) => setProgressInfo({ current, total: count }),
        onLog: (line) => setTerminalData((previous) => previous + line + '\n'),
      });
      if (loadIdRef.current !== loadId) return;
      const blob = new Blob([bytes], { type: 'application/pdf' });
      revokeDownload();
      const result = { url: URL.createObjectURL(blob), filename: getOrganizedFilename(fileInfo?.name), size: blob.size };
      downloadRef.current = result;
      setDownload(result);
      lastSavedPagesRef.current = snapshot;
      setPhase('done');
    } catch (err) {
      if (loadIdRef.current !== loadId) return;
      const outOfMemory = err instanceof RangeError || /out of memory|allocation failed|array buffer/i.test(String(err?.message));
      const reported = outOfMemory
        ? new Error('The browser ran out of memory while building the PDF. Close other tabs or remove fewer pages at once, then try again.')
        : err;
      setSaveError(`${handleError(reported, 'Saving failed')} Your changes have been kept.`);
      setPhase('ready');
    }
  };

  useEffect(() => {
    if (phase === 'done') downloadLinkRef.current?.focus();
  }, [phase]);

  const keepEditing = () => {
    revokeDownload();
    setTerminalData('');
    setProgressInfo({ current: 0, total: 0 });
    setPhase('ready');
    focusPage(activePage);
  };

  // ------------------------------------------------------------------ render

  const changes = [
    po.removedCount > 0 && `${po.removedCount} removed`,
    po.rotatedCount > 0 && `${po.rotatedCount} rotated`,
  ].filter(Boolean);
  const summary = [`${total} of ${plural(po.pageCount, 'page')}`, ...changes].join(' · ');
  // With nothing selected, the rotate buttons turn the whole document.
  const rotateTargets = selectedCount > 0 ? selectedInOrder : order;
  const rotateScope = selectedCount > 0 ? plural(selectedCount, 'selected page') : 'all pages';
  const hasDocument = phase === 'ready' || phase === 'saving' || phase === 'done';
  const previewPosition = preview ? order.indexOf(preview.id) : -1;

  const dropHandlers = {
    onDragOver: (e) => {
      e.preventDefault();
      if (phase !== 'saving' && e.dataTransfer.types?.includes('Files')) setIsDragOver(true);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setIsDragOver(false);
    },
    onDrop: (e) => {
      e.preventDefault();
      setIsDragOver(false);
      if (phase !== 'saving' && e.dataTransfer.files.length > 0) acceptFiles(e.dataTransfer.files);
    },
  };

  return (
    <>
      {phase !== 'error' && (
      <div
        className="card relative mb-6"
        data-wide={phase === 'ready' ? '' : undefined}
        {...dropHandlers}
      >
        {isDragOver && <DropOverlay>Drop your PDF here</DropOverlay>}

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          onChange={onFileInputChange}
          id="organize-file"
          className="hidden"
        />

        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {announcement}
        </div>

        {phase === 'empty' && (
          <Dropzone
            title="Drop PDF here or click to browse"
            hint="PDF only · Up to 200 MB per file"
            label="Browse for a PDF file to organize"
            onBrowse={() => fileInputRef.current?.click()}
          />
        )}

        {phase === 'loading' && (
          <div className="space-y-4 text-center">
            <div className="spinner mx-auto" role="status" aria-label="Loading" />
            <p className="break-words text-lg font-medium text-ink">Reading {fileInfo?.name}...</p>
          </div>
        )}

        {/* Kept mounted while saving and when done, so rendered thumbnails survive "Keep editing" */}
        {hasDocument && (
          <div className={phase === 'ready' ? '' : 'hidden'}>
            {/* File row */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink truncate" title={fileInfo?.name}>
                  {fileInfo?.name}
                </p>
                <p className="text-xs text-secondary">
                  {plural(po.pageCount, 'page')} · {formatBytes(fileInfo?.size)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  className={toolbarButton}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Replace PDF
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={startOver}
                >
                  Close PDF
                </button>
              </div>
            </div>

            {/* Toolbar */}
            <div
              role="toolbar"
              aria-label="Page tools"
              aria-disabled={locked || undefined}
              className="rounded-[var(--radius)] border border-line bg-surface-subtle p-3 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="text-sm font-semibold text-ink tabular-nums">
                  {summary}
                  {selectedCount > 0 && <span className="font-normal text-secondary"> · {selectedCount} selected</span>}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={toolbarButton} onClick={undo} disabled={locked || !po.canUndo} aria-keyshortcuts="Control+Z Meta+Z" title="Undo (Ctrl+Z)">
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" /></svg>
                    Undo
                  </button>
                  <button type="button" className={toolbarButton} onClick={redo} disabled={locked || !po.canRedo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" title="Redo (Ctrl+Shift+Z or Ctrl+Y)">
                    Redo
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 14l5-5-5-5m5 5H9.5a5.5 5.5 0 000 11H13" /></svg>
                  </button>
                  <button
                    type="button"
                    className="btn btn-success btn-sm px-4"
                    onClick={save}
                    disabled={!canDownload}
                    title={`Build the organized PDF. ${LIMITATION_NOTE}`}
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                    Download
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={toolbarButton}
                  aria-pressed={selectMode}
                  disabled={locked}
                  onClick={() => setSelectMode((on) => !on)}
                  title="When on, tapping a page selects it"
                >
                  Select
                </button>
                <button type="button" className={toolbarButton} disabled={locked || allSelected} onClick={() => { actions.selectAll(); announce(`All ${total} pages selected.`); }}>
                  Select all
                </button>
                <button type="button" className={toolbarButton} disabled={locked || selectedCount === 0} onClick={() => { actions.clearSelection(); announce('Selection cleared.'); }}>
                  Clear selection
                </button>
                <button type="button" className={toolbarButton} disabled={locked} onClick={() => actions.selectParity('odd')} title="Select odd-numbered pages (original numbering)">
                  Select odd
                </button>
                <button type="button" className={toolbarButton} disabled={locked} onClick={() => actions.selectParity('even')} title="Select even-numbered pages (original numbering)">
                  Select even
                </button>
                <span className="hidden sm:block h-6 w-px bg-line" aria-hidden="true" />
                <button type="button" className={toolbarButton} disabled={locked || total < 2} onClick={onReverse}>
                  Reverse order
                </button>
                <button type="button" className={toolbarButton} disabled={locked} onClick={onResetOrder} title="Back to the original order; removed pages stay removed">
                  Reset order
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={`Rotate ${rotateScope}`} className="flex items-center gap-2">
                  <span className="text-sm text-secondary" aria-hidden="true">
                    Rotate {selectedCount > 0 ? `selected (${selectedCount})` : 'all'}
                  </span>
                  <button type="button" className={toolbarButton} disabled={locked} onClick={() => rotate(rotateTargets, -90)} aria-label={`Left: rotate ${rotateScope} left`} title={`Rotate ${rotateScope} left`}>
                    <RotateLeftIcon className="h-4 w-4" />
                    Left
                  </button>
                  <button type="button" className={toolbarButton} disabled={locked} onClick={() => rotate(rotateTargets, 90)} aria-label={`Right: rotate ${rotateScope} right`} title={`Rotate ${rotateScope} right`}>
                    <RotateRightIcon className="h-4 w-4" />
                    Right
                  </button>
                </div>
                <span className="hidden sm:block h-6 w-px bg-line" aria-hidden="true" />
                <button
                  type="button"
                  className={`${toolbarButton} enabled:hover:text-danger`}
                  disabled={locked || !canRemoveSelected}
                  onClick={onRemoveSelected}
                >
                  Remove selected ({selectedCount})
                </button>
                <span className="hidden sm:block h-6 w-px bg-line" aria-hidden="true" />
                <form onSubmit={onRemoveByText} className="flex min-w-0 flex-wrap items-center gap-2" noValidate>
                  <label htmlFor={removeInputId} className="text-sm font-medium text-ink">
                    Remove pages
                  </label>
                  <input
                    id={removeInputId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="e.g. 3-5, 8"
                    value={removeText}
                    disabled={locked}
                    onChange={(e) => {
                      setRemoveText(e.target.value);
                      if (removeError) setRemoveError('');
                    }}
                    aria-invalid={removeError ? true : undefined}
                    aria-describedby={removeError ? `${removeInputId}-error` : `${removeInputId}-hint`}
                    className="input !py-2 text-sm flex-1 min-w-0 sm:flex-none sm:!w-44"
                  />
                  <button type="submit" className={toolbarButton} disabled={locked || !removeText.trim()}>
                    Remove
                  </button>
                  <span id={`${removeInputId}-hint`} className="text-xs text-secondary">
                    Original page numbers.
                  </span>
                  {removeError && (
                    <p id={`${removeInputId}-error`} role="alert" className="basis-full text-xs text-danger">
                      {removeError}
                    </p>
                  )}
                </form>
              </div>
            </div>

            {/* Hints and notices */}
            <div className="mt-2 space-y-1 text-xs">
              {allSelected && total > 0 && (
                <p className="text-secondary">
                  All pages are selected. At least one page must remain, so they can't all be removed.
                </p>
              )}
              {total === 1 && (
                <p className="text-secondary">
                  This is the last remaining page, so it can't be removed.
                </p>
              )}
            </div>

            {undoNotice && (
              <div key={undoNotice.key} className="mt-3 flex items-center justify-between gap-3 rounded-[var(--radius)] border border-line bg-surface px-3 py-2 text-sm">
                <span className="text-ink">{undoNotice.message}</span>
                <button
                  type="button"
                  onClick={undo}
                  disabled={!po.canUndo}
                  className="rounded font-semibold text-ink underline-offset-4 hover:underline"
                >
                  Undo
                </button>
              </div>
            )}

            {saveError && (
              <div role="alert" className="mt-3 rounded-[var(--radius)] border border-danger-line bg-danger-surface p-3">
                <pre className="text-sm text-danger whitespace-pre-wrap break-words font-mono">{saveError}</pre>
              </div>
            )}

            <p id={instructionsId} className="sr-only">
              Press Space to pick up a page, the arrow keys to move it, and Space or Enter to drop it. Escape cancels the move.
              Arrow keys move between pages; Shift plus arrow keys extends the selection. Press X or Control plus Space to select a page,
              R to rotate it right, Shift plus R to rotate it left, Delete to remove it, and Enter to open a larger preview. Control plus Z undoes, Control plus Shift plus Z redoes.
              With several pages selected, picking up, dragging, or rotating one applies to them all.
            </p>

            {/* Grid */}
            <div
              ref={scrollRef}
              className="mt-3 max-h-[70vh] overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-line p-2 sm:p-3"
              inert={locked ? '' : undefined}
            >
              <div
                ref={setGridRef}
                role="listbox"
                aria-multiselectable="true"
                aria-label={`Pages of ${fileInfo?.name || 'the PDF'}`}
                aria-describedby={instructionsId}
                className="organize-grid"
                onKeyDown={onGridKeyDown}
                onBlur={onGridBlur}
                onClick={onGridClick}
                onPointerDown={onGridPointerDown}
                onPointerUp={onGridPointerUp}
                onDoubleClick={onGridDoubleClick}
              >
                {order.map((id, position) => (
                  <PageThumbnail
                    key={id}
                    pageIndex={id}
                    position={position}
                    rotation={rotations[id] || 0}
                    total={total}
                    selected={selected.has(id)}
                    active={id === activePage}
                    dragging={dragSet.has(id)}
                    pickedUp={pickupSet ? pickupSet.has(id) : false}
                    removable={total > 1}
                    size={pageSizes[id]}
                    store={store}
                    register={register}
                    describedBy={instructionsId}
                  />
                ))}
              </div>
            </div>

            <p className="mt-3 flex items-start gap-1.5 text-xs text-secondary">
              <svg className="mt-px h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              <span>Lossless: pages are never re-rendered or recompressed. {LIMITATION_NOTE}</span>
            </p>
          </div>
        )}

        {phase === 'saving' && (
          <div className="space-y-4 text-center" aria-live="polite">
            <div className="spinner mx-auto" role="status" aria-label="Processing" />
            <p className="text-lg font-medium text-ink">Building your organized PDF...</p>

            {showProgressBar && progressInfo.total > 0 && (
              <div className="bg-surface-subtle border border-line rounded-[var(--radius)] p-4 mt-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-semibold text-ink">Processing Progress</h4>
                  <span className="text-sm text-secondary">
                    Page {progressInfo.current} of {progressInfo.total}
                  </span>
                </div>
                <div
                  className="progress-track mb-2"
                  role="progressbar"
                  aria-label="Processing progress"
                  aria-valuemin={0}
                  aria-valuemax={progressInfo.total}
                  aria-valuenow={progressInfo.current}
                >
                  <div className="progress-bar" style={{ width: `${(progressInfo.current / progressInfo.total) * 100}%` }} />
                </div>
                <div className="flex justify-between text-xs text-secondary">
                  <span>{Math.round((progressInfo.current / progressInfo.total) * 100)}% Complete</span>
                  <span>{progressInfo.current}/{progressInfo.total} pages</span>
                </div>
              </div>
            )}

          </div>
        )}

        {phase === 'done' && download && (
          <div className="fade-in text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-line-strong text-ink">
              <svg aria-hidden="true" className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12 4 4L19 6" />
              </svg>
            </div>
            <h3 className="text-xl font-semibold text-ink mb-2">Your file is ready</h3>
            <p className="mb-6 text-sm text-secondary">
              {[plural(total, 'page'), ...changes, formatBytes(download.size)].join(' · ')}
            </p>

            <div className="flex flex-col items-center justify-center mb-6">
              <a
                ref={downloadLinkRef}
                href={download.url}
                download={download.filename}
                className="btn btn-success w-full max-w-full px-6 py-3 text-base sm:w-auto"
              >
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span className="break-all">Download {download.filename}</span>
              </a>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 border-t border-line pt-5">
              <button
                onClick={keepEditing}
                className="btn btn-ghost w-full sm:w-auto"
              >
                Keep editing
              </button>
              <button
                onClick={resetAll}
                className="btn btn-secondary w-full sm:w-auto"
              >
                Start over
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {phase === 'error' && (
        <div className="rounded-[var(--radius-lg)] border border-danger-line bg-danger-surface p-6 text-center">
          <div className="mb-4 text-danger">
            <p className="text-lg font-semibold mb-2">An error occurred while processing your PDF:</p>
            <div className="rounded-[var(--radius)] border border-danger-line bg-surface p-4 text-left">
              <pre role="alert" className="text-sm text-danger whitespace-pre-wrap break-words font-mono">{loadError}</pre>
            </div>
          </div>
          <button onClick={resetAll} className="btn btn-danger">
            Try Again
          </button>
        </div>
      )}

      {showTerminalOutput && (
        <section className="mt-4 rounded-[var(--radius)] border border-line bg-gray-900 p-4 text-gray-100" aria-label="Processing log">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium">Terminal output</h3>
            <span className="text-xs text-gray-400">{phase === 'saving' ? 'Live' : 'Ready'}</span>
          </div>
          <div className="max-h-40 overflow-y-auto rounded-[var(--radius)] bg-gray-950 p-3">
            <pre className="whitespace-pre-wrap break-words font-mono text-xs text-gray-200">{terminalData || 'Processing output will appear here.'}</pre>
          </div>
        </section>
      )}

      {preview && previewPosition !== -1 && (
        <PreviewDialog
          pageIndex={preview.id}
          position={previewPosition}
          rotation={rotations[preview.id] || 0}
          total={total}
          renderPreview={renderPreview}
          onClose={closePreview}
        />
      )}
    </>
  );
}
