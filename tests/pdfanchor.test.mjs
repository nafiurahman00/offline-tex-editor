// Tests for finding text selected in the PDF in the source (offline_tex_editor/static/pdfanchor.js). Run with:
// node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pdfWords, sourceWords, sourceRange } from '../offline_tex_editor/static/pdfanchor.js';

const SOURCE = [
  '\\section{Some mathematics}',                                                // 1
  '\\label{sec:math}',                                                          // 2
  'The Gaussian integral, which Section~\\ref{sec:intro} promised, is',         // 3
  '\\begin{equation}',                                                          // 4
  '  \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}.',                // 5
  '\\end{equation}',                                                            // 6
  'A \\textbf{bold claim} about the integral. % not in the PDF',               // 7
  'A sufficiently long sentence, broken across lines in the PDF.',             // 8
].join('\n') + '\n';
const found = (line, selected) => { const r = sourceRange(SOURCE, line, selected); return r && SOURCE.slice(r.from, r.to); };

test('the words of a PDF selection', () => {
  assert.deepEqual(pdfWords('The Gaussian integral, which'), ['the', 'gaussian', 'integral', 'which']);
  assert.deepEqual(pdfWords('a ﬁle and an ofﬂine editor'), ['a', 'file', 'and', 'an', 'offline', 'editor']);
  assert.deepEqual(pdfWords('suﬃ-\nciently long'), ['sufficiently', 'long']);   // a hyphen added at a line end
  assert.deepEqual(pdfWords(' \n'), []);
});

test('the words of the source: not commands, not comments', () => {
  const words = sourceWords(SOURCE, SOURCE.indexOf('A \\textbf'), SOURCE.indexOf('A sufficiently')).map(w => w.word);
  assert.deepEqual(words, ['a', 'bold', 'claim', 'about', 'the', 'integral']);
  assert.deepEqual(sourceWords('50\\% of it', 0, 10).map(w => w.word), ['50', 'of', 'it']);   // \% is not a comment
});

test('found around the SyncTeX line, skipping markup and words the source writes differently', () => {
  assert.equal(found(3, 'Gaussian integral'), 'Gaussian integral');
  assert.equal(found(3, 'Gaussian integral, which Section 1 promised, is'),
    'Gaussian integral, which Section~\\ref{sec:intro} promised, is');
  assert.equal(found(7, 'bold claim about the integral'), 'bold claim} about the integral');
  assert.equal(found(5, 'Gaussian integral'), 'Gaussian integral');   // SyncTeX a few lines off
  assert.equal(found(8, 'suﬃ-\nciently long sentence'), 'sufficiently long sentence');
});

test('of two places, the one nearest the line', () => {
  const twice = 'the integral here\n' + 'x\n'.repeat(4) + 'the integral there\n';
  const r = sourceRange(twice, 6, 'the integral');
  assert.equal(r.from, twice.lastIndexOf('the integral'));
  assert.equal(sourceRange(twice, 1, 'the integral').from, 0);
});

test('null when the words are not there', () => {
  assert.equal(sourceRange(SOURCE, 3, 'completely different words here'), null);
  assert.equal(sourceRange(SOURCE, 3, '1'), null);              // only the number of a \ref
  assert.equal(sourceRange(SOURCE, 40, 'Gaussian integral'), null);   // far from the line SyncTeX gave
  assert.equal(sourceRange(SOURCE, 3, ''), null);
});
