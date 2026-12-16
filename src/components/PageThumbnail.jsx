import { memo, useCallback, useRef, useSyncExternalStore } from 'react';
import { RotateRightIcon } from './Icons.jsx';

// One page card in the Organize grid. Purely presentational: all pointer and
// keyboard handling is delegated to the grid (see OrganizePages.jsx), which
// identifies the card by `data-sort-key` and buttons by `data-action`.
//
// The card subscribes to its own thumbnail in the store, so a finished render
// re-renders only this card. It is keyed by original page index and memoised,
// so moving other pages only re-renders cards whose position changed.

const FRAME_RATIO = 3 / 4; // matches aspect-[3/4] below

const isSideways = (rotation) => rotation % 180 !== 0;

/** Size that fits a page shape into the fixed frame without distortion. */
function fitStyle(width, height) {
  return {
    aspectRatio: `${width} / ${height}`,
    ...(width / height <= FRAME_RATIO ? { height: '100%' } : { width: '100%' }),
  };
}

/** Scale that makes a page fitted upright fit the frame again once it lies sideways. */
function sidewaysScale(width, height) {
  const ratio = width / height;
  const fittedHeight = (w, h, r) => Math.min(h, w / r);
  return Math.min(FRAME_RATIO, 1 / ratio) / fittedHeight(FRAME_RATIO, 1, ratio);
}

/** Cumulative angle for CSS, so a turn always animates the short way round (270 -> 0 is +90). */
function useContinuousAngle(rotation) {
  const angle = useRef(rotation);
  const turn = ((((rotation - angle.current) % 360) + 540) % 360) - 180;
  angle.current += turn;
  return angle.current;
}

function PageThumbnail({
  pageIndex,
  position,
  rotation,
  total,
  selected,
  active,
  dragging,
  pickedUp,
  removable,
  size,
  store,
  register,
  describedBy,
}) {
  const subscribe = useCallback((listener) => store.subscribe(pageIndex, listener), [store, pageIndex]);
  const getSnapshot = useCallback(() => store.get(pageIndex), [store, pageIndex]);
  const thumb = useSyncExternalStore(subscribe, getSnapshot);
  const frameRef = useCallback((el) => register(pageIndex, el), [register, pageIndex]);

  const pageNumber = pageIndex + 1;
  // Every page sits in the same frame, so portrait, landscape, and mixed-size
  // documents all line up in the grid. Rotation is a transform on the cached
  // image, so turning a page never renders it again.
  const width = thumb?.width || size?.width || 3;
  const height = thumb?.height || size?.height || 4;
  const angle = useContinuousAngle(rotation);
  const scale = isSideways(rotation) ? sidewaysScale(width, height) : 1;
  const shapeStyle = { ...fitStyle(width, height), transform: `rotate(${angle}deg) scale(${scale})` };

  return (
    <div
      role="option"
      id={`organize-page-${pageIndex}`}
      data-sort-key={pageIndex}
      tabIndex={active ? 0 : -1}
      aria-selected={selected}
      aria-label={`Original page ${pageNumber}, position ${position + 1} of ${total}${rotation ? `, rotated ${rotation} degrees` : ''}`}
      aria-describedby={describedBy}
      className={`relative flex flex-col rounded-[var(--radius)] border bg-surface p-2 cursor-grab select-none outline-none transition-[border-color,box-shadow,opacity] duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-primary-400 dark:focus-visible:ring-offset-gray-800 ${
        selected
          ? 'border-primary-500 ring-1 ring-primary-500 dark:border-primary-400 dark:ring-primary-400'
          : 'border-line hover:border-line-strong'
      } ${dragging ? 'opacity-40' : ''} ${pickedUp ? 'shadow-medium ring-2 ring-primary-500 dark:ring-primary-400' : ''}`}
      style={{ touchAction: 'manipulation', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
    >
      <div ref={frameRef} className="relative w-full aspect-[3/4] rounded-lg bg-muted-50 dark:bg-gray-900/60 overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center p-1.5">
          {thumb?.url ? (
            <img
              src={thumb.url}
              alt=""
              draggable={false}
              className="block max-w-full max-h-full bg-white shadow-soft pointer-events-none transition-transform duration-200"
              style={shapeStyle}
            />
          ) : thumb?.error ? (
            <div
              className="flex max-w-full max-h-full items-center justify-center p-1 text-center text-[11px] leading-tight text-secondary bg-surface border border-dashed border-muted-300 dark:border-gray-600"
              style={isSideways(rotation) ? fitStyle(height, width) : fitStyle(width, height)}
            >
              Preview unavailable
            </div>
          ) : (
            // Static on purpose: a pulse animation on hundreds of skeletons
            // costs ~40 ms per frame while scrolling.
            <div className="max-w-full max-h-full rounded-sm bg-muted-200 transition-transform duration-200 dark:bg-gray-700" style={shapeStyle} />
          )}
        </div>

        {/* Selection checkbox (pointer only; keyboard users press X or Ctrl+Space) */}
        <span
          data-action="toggle"
          data-no-drag=""
          aria-hidden="true"
          title={selected ? `Deselect page ${pageNumber}` : `Select page ${pageNumber}`}
          className={`absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-md border cursor-pointer transition-colors motion-reduce:transition-none ${
            selected
              ? 'bg-primary-600 border-primary-600 text-white dark:bg-primary-500 dark:border-primary-500'
              : 'bg-white/95 border-muted-300 text-transparent hover:border-muted-500 dark:bg-gray-800/95 dark:border-gray-500 dark:hover:border-gray-400'
          }`}
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
          </svg>
        </span>

        {/* Remove button (pointer only; keyboard users press Delete) */}
        <button
          type="button"
          data-action="remove"
          tabIndex={-1}
          disabled={!removable}
          aria-label={`Remove page ${pageNumber}`}
          title={removable ? `Remove page ${pageNumber}` : "The last remaining page can't be removed"}
          className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-md border border-muted-200 bg-white/95 text-muted-500 hover:text-red-600 hover:border-red-300 hover:bg-red-50 dark:border-gray-600 dark:bg-gray-800/95 dark:text-muted-400 dark:hover:text-red-400 dark:hover:bg-red-900/30 transition-colors motion-reduce:transition-none disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white/95 disabled:hover:text-muted-500"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        {/* Rotate button (pointer only; keyboard users press R or Shift+R) */}
        <button
          type="button"
          data-action="rotate"
          tabIndex={-1}
          aria-label={`Rotate page ${pageNumber} right`}
          title={`Rotate page ${pageNumber} right`}
          className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-md border border-muted-200 bg-white/95 text-muted-500 transition-colors hover:border-muted-500 hover:bg-white hover:text-gray-900 dark:border-gray-600 dark:bg-gray-800/95 dark:text-muted-400 dark:hover:border-gray-400 dark:hover:bg-gray-800 dark:hover:text-white"
        >
          <RotateRightIcon className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-1 px-0.5 text-xs">
        <span className="font-semibold text-ink">p. {pageNumber}</span>
        <span className="tabular-nums text-secondary" title="Current position">
          #{position + 1}
        </span>
      </div>
    </div>
  );
}

export default memo(PageThumbnail);
