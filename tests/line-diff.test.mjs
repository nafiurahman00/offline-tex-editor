import test from 'node:test';
import assert from 'node:assert/strict';
import { lineDiff, textDiff } from '../offline_tex_editor/static/line-diff.js';

function apply(before, hunks) {
  const result = [...before];
  for (const h of [...hunks].reverse()) result.splice(h.from, h.to - h.from, ...h.lines);
  return result;
}

test('separate changes preserve unchanged lines between hunks', () => {
  assert.deepEqual(lineDiff(['a', 'b', 'c', 'd', 'e'], ['a', 'B', 'c', 'D', 'e']), [
    { from: 1, to: 2, lines: ['B'] }, { from: 3, to: 4, lines: ['D'] },
  ]);
});

test('insertions, deletions, empty lines, repeats and Unicode reconstruct the proposal', () => {
  for (const [before, after] of [
    [[], []], [[], ['first']], [['last'], []], [[''], ['']],
    [['a', 'b'], ['first', 'a', 'b', 'last']],
    [['a', 'b', 'c'], ['a', 'c']], [['a', 'a', 'b'], ['a', 'b', 'a']],
    [['a', '', '😀', ''], ['a', '😀', '', 'new', '']],
  ]) assert.deepEqual(apply(before, lineDiff(before, after)), after);
});

test('many small combinations reconstruct exactly with ordered, nonoverlapping hunks', () => {
  let seed = 137;
  const random = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const text = () => Array.from({ length: random(30) }, () => ['', 'a', 'b', '😀', '\\cite{x}'][random(5)]);
  for (let i = 0; i < 1000; i++) {
    const before = text(), after = text(), hunks = lineDiff(before, after);
    let end = 0;
    for (const h of hunks) {
      assert.ok(h.from >= end && h.to >= h.from && h.to <= before.length);
      end = h.to;
    }
    assert.deepEqual(apply(before, hunks), after);
  }
});

test('large unrelated input falls back to a bounded replacement with context intact', () => {
  const before = ['start', ...Array.from({ length: 5000 }, (_, i) => `old ${i}`), 'end'];
  const after = ['start', ...Array.from({ length: 5000 }, (_, i) => `new ${i}`), 'end'];
  const hunks = lineDiff(before, after);
  assert.deepEqual(hunks, [{ from: 1, to: 5001, lines: after.slice(1, -1) }]);
  assert.deepEqual(apply(before, hunks), after);
});

test('word diffs show only new words, keeping unchanged sentence text out of the preview', () => {
  assert.deepEqual(textDiff('A 😀 old sentence with \\cite{key}.', 'A 😀 clearer sentence with \\cite{key}.'), [
    { from: 5, to: 8, text: 'clearer' },
  ]);
  assert.deepEqual(textDiff('First.\n\nSecond.', 'First.\n\nNew paragraph.\n\nSecond.'), [
    { from: 8, to: 8, text: 'New paragraph.\n\n' },
  ]);
});

test('word diff ranges preserve whitespace, LaTeX, Unicode and newline edits exactly', () => {
  for (const [before, after] of [
    ['', 'New text.'], ['Delete all.', ''], ['a\nb\n', 'a\nB\n'],
    ['a\nb', 'a b'], ['a b', 'a\nb'], ['a\nb', 'a\n\nb'],
    ['Same text.', 'Same text.'], ['a  b', 'a b'],
    ['\\textbf{hello} 😀 café.', '\\emph{hello} 😄 café!'],
    ['unchanged\nold words\nunchanged\nold words\n', 'unchanged\nnew words\nunchanged\nother words\n'],
  ]) {
    let result = before;
    for (const e of textDiff(before, after).reverse()) result = result.slice(0, e.from) + e.text + result.slice(e.to);
    assert.equal(result, after);
  }
});
