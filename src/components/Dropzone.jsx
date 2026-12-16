import { UploadIcon } from './Icons.jsx';

/** Browse area used by every tool. Drops are handled by the card around it (see DropOverlay). */
export default function Dropzone({ title, hint, label, error, onBrowse }) {
  return (
    <div className="dropzone mt-4 p-[31px] text-center sm:p-[39px]">
      <button
        type="button"
        onClick={onBrowse}
        className="dropzone-trigger mx-auto flex w-full max-w-xl flex-col items-center gap-3 px-4 py-2"
        aria-label={label}
      >
        <UploadIcon />
        <span className="text-base font-semibold">{title}</span>
        <span className="text-sm text-secondary">{hint}</span>
      </button>
      {error && (
        <p className="mt-3 text-sm font-medium text-danger" role="alert">{error}</p>
      )}
    </div>
  );
}

/** Covers a `relative` card while files are dragged over it. */
export function DropOverlay({ children }) {
  return (
    <div className="drop-overlay">
      <UploadIcon />
      {children}
    </div>
  );
}
