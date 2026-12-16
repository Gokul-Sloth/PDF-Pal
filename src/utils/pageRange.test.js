import { describe, it, expect } from 'vitest';
import { validatePageRange, parsePageRangeList } from './pageRange.js';

describe('validatePageRange (shared with Split)', () => {
  it('accepts valid ranges', () => {
    expect(validatePageRange(1, 1, 5)).toBeNull();
    expect(validatePageRange(2, 5, 5)).toBeNull();
    expect(validatePageRange(3, 9, 0)).toBeNull();
  });

  it('rejects reversed, zero, and non-numeric ranges', () => {
    expect(validatePageRange(5, 2, 9)).toMatch(/End page must be greater/);
    expect(validatePageRange(0, 2, 9)).toMatch(/valid page numbers/);
    expect(validatePageRange(NaN, 2, 9)).toMatch(/valid page numbers/);
  });

  it('rejects pages past the end of the document', () => {
    expect(validatePageRange(1, 6, 5)).toMatch(/cannot exceed .*\(5\)/);
  });
});

describe('parsePageRangeList', () => {
  it('parses single pages and ranges into sorted unique numbers', () => {
    expect(parsePageRangeList('3-5, 8', 10)).toEqual({ pages: [3, 4, 5, 8], error: null });
    expect(parsePageRangeList(' 8 ,3- 4;4 ', 10)).toEqual({ pages: [3, 4, 8], error: null });
  });

  it('reports bad tokens and out-of-range pages', () => {
    expect(parsePageRangeList('', 10).error).toMatch(/Enter page numbers/);
    expect(parsePageRangeList('2, abc', 10).error).toMatch(/"abc" is not a page/);
    expect(parsePageRangeList('5-3', 10).error).toMatch(/End page/);
    expect(parsePageRangeList('9-12', 10).error).toMatch(/cannot exceed/);
  });
});
