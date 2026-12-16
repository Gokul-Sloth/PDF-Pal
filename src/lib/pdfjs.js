import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Single source of truth for the PDF.js worker configuration. Every feature that
// renders with PDF.js (PDF -> image conversion, Organize thumbnails) imports the
// library from here so there is exactly one worker setup in the app.
//
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * True when an error means the PDF.js worker script could not be loaded
 * (offline, CDN blocked by a network policy, etc.). PDF.js then tries a
 * main-thread "fake worker" from the same URL, which fails the same way.
 */
export function isWorkerLoadError(err) {
  const message = String(err?.message || err || '');
  return /fake worker|worker.*(fail|load|import)|failed to fetch dynamically imported module/i.test(message);
}

export { pdfjsLib };
