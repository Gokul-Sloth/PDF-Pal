import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import {
  inspectPdf,
  organizePdf,
  getOrganizedFilename,
  ENCRYPTED_MESSAGE,
  UNREADABLE_MESSAGE,
} from './organize-pdf.js';

async function makePdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Quarterly report');
  doc.setAuthor('Test Author');
  doc.addPage([600, 800]); // page 1, portrait
  doc.addPage([800, 500]); // page 2, landscape
  const rotated = doc.addPage([400, 600]); // page 3, rotated 90
  rotated.setRotation(degrees(90));
  doc.addPage([300, 300]); // page 4, square
  return doc.save();
}

describe('inspectPdf', () => {
  it('reads page count and displayed sizes with rotation applied', async () => {
    const info = await inspectPdf(await makePdf());
    expect(info.pageCount).toBe(4);
    expect(info.pageSizes).toEqual([
      { width: 600, height: 800 },
      { width: 800, height: 500 },
      { width: 600, height: 400 },
      { width: 300, height: 300 },
    ]);
  });

  it('rejects encrypted PDFs (no ignoreEncryption)', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    // Simulate an owner-password-only file: a trailer /Encrypt entry is enough
    // for pdf-lib to refuse it unless ignoreEncryption is set.
    doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: PDFName.of('Standard'), V: 1, R: 2 });
    const bytes = await doc.save({ useObjectStreams: false });
    await expect(inspectPdf(bytes)).rejects.toMatchObject({ code: 'encrypted', message: ENCRYPTED_MESSAGE });
  });

  it('rejects data that is not a PDF', async () => {
    const junk = new TextEncoder().encode('%PDF-1.7\nthis is not really a pdf');
    await expect(inspectPdf(junk)).rejects.toMatchObject({ message: UNREADABLE_MESSAGE });
  });
});

describe('organizePdf', () => {
  it('reorders and drops pages losslessly, keeping size, rotation and metadata', async () => {
    const source = await makePdf();
    const progress = [];
    const out = await organizePdf(source, [2, 0, 3], { onProgress: (d, t) => progress.push(`${d}/${t}`) });
    const result = await PDFDocument.load(out);

    expect(result.getPageCount()).toBe(3);
    const pages = result.getPages();
    expect(pages.map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [400, 600],
      [600, 800],
      [300, 300],
    ]);
    expect(pages.map((p) => p.getRotation().angle)).toEqual([90, 0, 0]);
    expect(result.getTitle()).toBe('Quarterly report');
    expect(result.getAuthor()).toBe('Test Author');
    expect(progress).toEqual(['1/3', '2/3', '3/3']);
  });

  it('adds rotation to the rotation a page already has', async () => {
    const out = await organizePdf(await makePdf(), [2, 1, 0, 3], { rotations: { 2: 90, 1: 270, 3: 180 } });
    const pages = (await PDFDocument.load(out)).getPages();
    expect(pages.map((p) => p.getRotation().angle)).toEqual([180, 270, 0, 180]);
    expect([pages[0].getWidth(), pages[0].getHeight()]).toEqual([400, 600]); // content box untouched
  });

  it('wraps a page back to upright', async () => {
    const out = await organizePdf(await makePdf(), [2], { rotations: { 2: 270 } });
    expect((await PDFDocument.load(out)).getPage(0).getRotation().angle).toBe(0);
  });

  it('does not modify or detach the source bytes', async () => {
    const source = await makePdf();
    const copy = source.slice();
    await organizePdf(source, [1, 0]);
    expect(source.byteLength).toBe(copy.byteLength);
    expect(Buffer.from(source).equals(Buffer.from(copy))).toBe(true);
  });

  it('rejects empty or out-of-range orders', async () => {
    const source = await makePdf();
    await expect(organizePdf(source, [])).rejects.toThrow(/at least one page/);
    await expect(organizePdf(source, [0, 9])).rejects.toThrow(/outside/);
  });
});

describe('getOrganizedFilename', () => {
  it('appends -organized once', () => {
    expect(getOrganizedFilename('report.pdf')).toBe('report-organized.pdf');
    expect(getOrganizedFilename('report-organized.pdf')).toBe('report-organized.pdf');
    expect(getOrganizedFilename('report-organized (2).PDF')).toBe('report-organized.pdf');
  });

  it('strips characters that are not allowed in file names', () => {
    expect(getOrganizedFilename('a<b>:c"d/e\\f|g?h*.pdf')).toBe('a_b_c_d_e_f_g_h-organized.pdf');
    expect(getOrganizedFilename('  .hidden. .pdf')).toBe('hidden-organized.pdf');
    expect(getOrganizedFilename('.pdf')).toBe('document-organized.pdf');
    expect(getOrganizedFilename('CON.pdf')).toBe('CON_-organized.pdf');
  });
});
