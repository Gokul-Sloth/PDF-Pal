import { describe, expect, it } from 'vitest';
import { uniqueFilenames } from './fileUtils.js';

describe('uniqueFilenames', () => {
  it('leaves distinct names alone', () => {
    expect(uniqueFilenames(['a.pdf', 'b.pdf'])).toEqual(['a.pdf', 'b.pdf']);
  });

  it('numbers repeats, ignoring case', () => {
    expect(uniqueFilenames(['a.pdf', 'A.pdf', 'a.pdf'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf']);
  });

  it('does not collide with a name that already has a number', () => {
    expect(uniqueFilenames(['a.pdf', 'a (2).pdf', 'a.pdf'])).toEqual(['a.pdf', 'a (2).pdf', 'a (3).pdf']);
  });
});
