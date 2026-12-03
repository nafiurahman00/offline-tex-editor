// Tests for reading the compiled PDF before submitting (offline_tex_editor/static/submitcheck.js). Run with:
// node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageLines, referencesPage } from '../offline_tex_editor/static/submitcheck.js';

test('lines from pdf.js text items', () => {
  assert.deepEqual(pageLines([{ str: 'R', hasEOL: false }, { str: 'EFERENCES', hasEOL: true }, { str: '[1] D. Knuth', hasEOL: false }]),
    ['REFERENCES', '[1] D. Knuth']);
  assert.deepEqual(pageLines([]), []);
});

test('the page where the references start', () => {
  assert.equal(referencesPage([['1 Introduction', 'See the references.'], ['References', '1. Knuth']]), 2);
  assert.equal(referencesPage([['Intro'], ['R EFERENCES'], ['References']]), 2);   // small capitals split in pieces
  assert.equal(referencesPage([['Intro'], ['7 References']]), 2);                  // numbered section
  assert.equal(referencesPage([['Bibliography']]), 1);
  assert.equal(referencesPage([['Intro'], ['Our references are below.']]), null);  // a sentence, not a heading
  assert.equal(referencesPage([]), null);
});
