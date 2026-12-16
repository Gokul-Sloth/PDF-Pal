// Page-range validation shared by Split (start/end inputs) and Organize
// ("Remove pages" text box). Page numbers are 1-based.

/**
 * Validates one inclusive page range.
 * @returns {string|null} An error message, or null when the range is valid.
 */
export function validatePageRange(startPage, endPage, maxPages = 0) {
  if (isNaN(startPage) || isNaN(endPage) || startPage < 1 || endPage < startPage) {
    return 'Please enter valid page numbers. End page must be greater than or equal to start page.';
  }
  if (maxPages > 0 && (startPage > maxPages || endPage > maxPages)) {
    return `Page numbers cannot exceed the total number of pages in the PDF (${maxPages}).`;
  }
  return null;
}

/**
 * Parses a list such as "3-5, 8" into sorted, unique 1-based page numbers.
 * Every range goes through validatePageRange, so the rules match Split.
 * @returns {{ pages: number[], error: string|null }}
 */
export function parsePageRangeList(text, maxPages = 0) {
  const tokens = String(text ?? '')
    .split(/[,;]/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return { pages: [], error: 'Enter page numbers or ranges, for example 3-5, 8.' };
  }

  const pages = new Set();
  for (const token of tokens) {
    const match = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) {
      return { pages: [], error: `"${token}" is not a page number or range. Use a format like 3-5, 8.` };
    }
    const start = parseInt(match[1], 10);
    const end = match[2] === undefined ? start : parseInt(match[2], 10);
    const error = validatePageRange(start, end, maxPages);
    if (error) return { pages: [], error };
    for (let page = start; page <= end; page++) pages.add(page);
  }

  return { pages: [...pages].sort((a, b) => a - b), error: null };
}
