import { PDFDocument, EncryptedPDFError, degrees } from 'pdf-lib';

// Lossless page reordering/rotation/removal with pdf-lib. Pages are copied as PDF
// objects (content streams, resources, size, rotation), never re-rendered, so
// Ghostscript is not involved. Rotating only changes the page's /Rotate entry.
//
// Known limitation: copyPages() copies pages only. Document-level bookmarks
// (outlines), interactive form fields (AcroForm), and links that point to
// removed pages are not kept in the output.

/** Largest document the Organize tab accepts. */
export const MAX_ORGANIZE_PAGES = 1000;

export const ENCRYPTED_MESSAGE = 'This PDF is password-protected. Remove the password and try again.';
export const UNREADABLE_MESSAGE = 'This file could not be read as a PDF.';

export class OrganizeError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'OrganizeError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

/** True for pdf-lib's EncryptedPDFError and PDF.js's PasswordException. */
export function isEncryptionError(err) {
  return (
    err instanceof EncryptedPDFError ||
    err?.name === 'EncryptedPDFError' ||
    err?.name === 'PasswordException' ||
    // pdf-lib ships an ES5 build in which subclassed errors lose their
    // prototype: `instanceof` is false and `name` is just "Error". Its message
    // is stable, so match that too.
    /PDFDocument\.load.*is encrypted/i.test(String(err?.message || ''))
  );
}

/**
 * Loads the source with pdf-lib. Never passes `ignoreEncryption: true`, so any
 * encrypted PDF is rejected, including ones protected only by an owner password.
 */
async function loadSource(sourceBytes) {
  let doc;
  try {
    doc = await PDFDocument.load(sourceBytes, { updateMetadata: false });
  } catch (err) {
    if (isEncryptionError(err)) throw new OrganizeError('encrypted', ENCRYPTED_MESSAGE, err);
    throw new OrganizeError('unreadable', UNREADABLE_MESSAGE, err);
  }
  if (doc.isEncrypted) throw new OrganizeError('encrypted', ENCRYPTED_MESSAGE);
  // pdf-lib parses leniently: a damaged file can "load" and only fail once the
  // page tree is touched, so read it here to turn that into a clear error.
  let pageCount = 0;
  try {
    pageCount = doc.getPageCount();
  } catch (err) {
    throw new OrganizeError('unreadable', UNREADABLE_MESSAGE, err);
  }
  if (pageCount === 0) throw new OrganizeError('unreadable', UNREADABLE_MESSAGE);
  return doc;
}

function normalizeAngle(angle) {
  const a = Math.round(Number(angle) || 0) % 360;
  return a < 0 ? a + 360 : a;
}

/**
 * Reads the page count and each page's displayed size (CropBox, with /Rotate
 * applied) so the grid can show correctly shaped placeholders before any
 * thumbnail is rendered.
 * @returns {Promise<{ pageCount: number, pageSizes: {width:number,height:number}[] }>}
 */
export async function inspectPdf(sourceBytes) {
  const doc = await loadSource(sourceBytes);
  let pages;
  try {
    pages = doc.getPages();
  } catch (err) {
    throw new OrganizeError('unreadable', UNREADABLE_MESSAGE, err);
  }

  if (pages.length > MAX_ORGANIZE_PAGES) {
    return { pageCount: pages.length, pageSizes: [] };
  }

  const pageSizes = pages.map((page) => {
    try {
      const box = page.getCropBox();
      const angle = normalizeAngle(page.getRotation().angle);
      const width = Math.abs(box.width) || 612;
      const height = Math.abs(box.height) || 792;
      return angle === 90 || angle === 270 ? { width: height, height: width } : { width, height };
    } catch {
      return { width: 612, height: 792 };
    }
  });
  return { pageCount: pages.length, pageSizes };
}

function copyMetadata(src, out) {
  const copy = (read, write) => {
    try {
      const value = read();
      if (value !== undefined && value !== null && value !== '') write(value);
    } catch {
      // Malformed metadata must never block the export.
    }
  };
  copy(() => src.getTitle(), (v) => out.setTitle(v));
  copy(() => src.getAuthor(), (v) => out.setAuthor(v));
  copy(() => src.getSubject(), (v) => out.setSubject(v));
  copy(() => src.getKeywords(), (v) => out.setKeywords([v]));
  copy(() => src.getCreator(), (v) => out.setCreator(v));
  copy(() => src.getCreationDate(), (v) => out.setCreationDate(v));
}

/**
 * Builds the organized PDF.
 * @param {Uint8Array} sourceBytes Original file bytes (must not be detached).
 * @param {number[]} order Original 0-based page indices, in output order.
 * @param {{ rotations?: Record<number, number>, onProgress?: (done:number,total:number)=>void, onLog?: (line:string)=>void }} [options]
 *   `rotations` maps original page indices to clockwise degrees, added to each page's own rotation.
 * @returns {Promise<Uint8Array>}
 */
export async function organizePdf(sourceBytes, order, { rotations = {}, onProgress, onLog } = {}) {
  const log = (line) => onLog && onLog(line);

  log('Loading source document with pdf-lib...');
  const src = await loadSource(sourceBytes);
  const pageCount = src.getPageCount();

  if (!Array.isArray(order) || order.length === 0) {
    throw new OrganizeError('invalid-order', 'The output must contain at least one page.');
  }
  for (const index of order) {
    if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
      throw new OrganizeError('invalid-order', `Page index ${index} is outside this ${pageCount}-page document.`);
    }
  }

  log(`Source has ${pageCount} page${pageCount === 1 ? '' : 's'}; output will have ${order.length}.`);
  const out = await PDFDocument.create();
  copyMetadata(src, out);

  log(`Copying ${order.length} page${order.length === 1 ? '' : 's'} (lossless, no re-rendering)...`);
  const copied = await out.copyPages(src, order);
  for (let i = 0; i < copied.length; i++) {
    const page = out.addPage(copied[i]);
    const turn = rotations[order[i]];
    if (turn) page.setRotation(degrees(normalizeAngle(page.getRotation().angle + turn)));
    if (onProgress) onProgress(i + 1, copied.length);
    // Yield now and then so the progress bar can paint on large documents.
    if ((i + 1) % 25 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  log('Writing PDF...');
  const bytes = await out.save();
  log(`Done: ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MB.`);
  return bytes;
}

/**
 * "<original-name>-organized.pdf", with characters that are not allowed in
 * file names replaced, and without stacking "-organized" on repeat exports.
 */
export function getOrganizedFilename(originalName) {
  let base = String(originalName ?? '').replace(/\.pdf$/i, '');
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_');
  base = base.replace(/^[\s._]+|[\s._]+$/g, '');
  // Drop an existing suffix, including the " (1)" a browser adds to duplicates.
  base = base.replace(/(?:-organized(?:\s*\(\d+\))?)+$/i, '').replace(/[\s._]+$/g, '');
  if (!base) base = 'document';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = `${base}_`;
  return `${base.slice(0, 180)}-organized.pdf`;
}
