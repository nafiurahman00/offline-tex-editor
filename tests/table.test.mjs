// Tests for pasting a copied table as a tabular (offline_tex_editor/static/table.js). Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCells, tableShape, tableRows, tabular, escapeTex, usesBooktabs } from '../offline_tex_editor/static/table.js';

// What DOMParser gives for the clipboard's HTML, reduced to what tableShape reads: tables of rows of cells, each cell
// [colSpan, rowSpan] (1 by default).
const doc = (...tables) => ({ querySelectorAll: () => tables.map(rows => ({
  rows: rows.map(cells => ({ cells: cells.map(([colSpan, rowSpan] = []) => ({ colSpan: colSpan || 1, rowSpan: rowSpan || 1 })) })) })) });
const grid = (rows, cols) => tableShape(doc(Array.from({ length: rows }, () => Array.from({ length: cols }, () => []))));

test('tab-separated cells, as spreadsheets copy them', () => {
  assert.deepEqual(parseCells('Model\tScore\r\nA\t0.91\r\nB\t0.87\r\n'), [['Model', 'Score'], ['A', '0.91'], ['B', '0.87']]);
  assert.deepEqual(parseCells('a\tb\nc\td'), [['a', 'b'], ['c', 'd']]);   // Google Sheets: no line break at the end
  assert.deepEqual(parseCells('a\t\n\tb'), [['a', ''], ['', 'b']]);      // empty cells
});

test('quoted cells hold tabs, line breaks and quotes', () => {
  assert.deepEqual(parseCells('"two\nlines"\t"say ""hi"""\nx\t"a\tb"'), [['two\nlines', 'say "hi"'], ['x', 'a\tb']]);
  assert.deepEqual(parseCells('"quoted" word\tb'), [['"quoted" word', 'b']]);   // not a quoted cell after all
});

test('the layout of the copied table', () => {
  assert.deepEqual(grid(2, 3), { cells: [3, 3], merged: false });
  assert.deepEqual(tableShape(doc([[[], [2]], [[], [], []]])), { cells: [2, 3], merged: true });   // colspan
  assert.equal(tableShape(doc([[[], [1, 2]], [[]]])).merged, true);                              // rowspan
  assert.equal(tableShape(doc()), null);                                                          // no table
  assert.equal(tableShape(doc([[[]]], [[[]]])), null);                     // two tables, or one inside another
});

test('only a copied table with two or more columns, no merged cells, and the same cells as the text counts', () => {
  assert.deepEqual(tableRows('a\tb\nc\td\n', grid(2, 2)), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(tableRows('a\tb', grid(1, 2)), [['a', 'b']]);   // a single row
  assert.equal(tableRows('a\tb\nc\td', null), null);              // tabs in plain text, such as code: no table
  assert.equal(tableRows('a\nb\nc', grid(3, 1)), null);            // one column
  assert.equal(tableRows('a\tb\nc', grid(2, 2)), null);            // rows of different lengths
  assert.equal(tableRows('a\tb\nc\td', tableShape(doc([[[], []], [[2]]]))), null);   // merged cells
  assert.equal(tableRows('Intro text\na\tb\nc\td', grid(2, 2)), null);             // text around the table
  assert.equal(tableRows('a\tb\tc\nd\te\tf', grid(2, 2)), null);  // the text does not match the table
  assert.equal(tableRows('', grid(1, 2)), null);
  assert.deepEqual(tableRows('"two\nlines"\t b  \nc\td', grid(2, 2)), [['two lines', 'b'], ['c', 'd']]);
});

test('empty cells and Unicode', () => {
  const rows = tableRows('Name\tΔt (s)\tNote\nCafé\t−0.5\t\n𝔼[X]\t\t—\n', grid(3, 3));
  assert.deepEqual(rows, [['Name', 'Δt (s)', 'Note'], ['Café', '−0.5', ''], ['𝔼[X]', '', '—']]);
  assert.equal(tabular(rows), ['\\begin{tabular}{lrl}', '\\hline', 'Name & Δt (s) & Note \\\\', '\\hline',
    'Café & −0.5 &  \\\\', '𝔼[X] &  & — \\\\', '\\hline', '\\end{tabular}'].join('\n'));
  assert.deepEqual(tableRows('\t\n\t', grid(2, 2)), [['', ''], ['', '']]);   // all empty
});

test('TeX special characters are escaped', () => {
  assert.equal(escapeTex('R&D: 50% of $10 #1 a_b {x} ~ ^ \\'),
    'R\\&D: 50\\% of \\$10 \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}');
});

test('a tabular with the header row ruled off and numbers right-aligned', () => {
  assert.equal(tabular([['Model', 'Accuracy', 'Notes'], ['A', '0.91', 'base'], ['B', '87%', '']]), [
    '\\begin{tabular}{lrl}', '\\hline', 'Model & Accuracy & Notes \\\\', '\\hline', 'A & 0.91 & base \\\\',
    'B & 87\\% &  \\\\', '\\hline', '\\end{tabular}'].join('\n'));
  assert.equal(tabular([['Year', 'Count'], ['2024', '1,204'], ['2025', '−3.5e2']], true), [
    '\\begin{tabular}{rr}', '\\toprule', 'Year & Count \\\\', '\\midrule', '2024 & 1,204 \\\\',
    '2025 & −3.5e2 \\\\', '\\bottomrule', '\\end{tabular}'].join('\n'));
  assert.equal(tabular([['a', 'b']], true), ['\\begin{tabular}{ll}', '\\toprule', 'a & b \\\\', '\\bottomrule',
    '\\end{tabular}'].join('\n'));
});

test('booktabs is used when the document loads it', () => {
  assert.ok(usesBooktabs('\\usepackage{booktabs}'));
  assert.ok(usesBooktabs('\\usepackage[table]{xcolor}\n\\usepackage{graphicx, booktabs}'));
  assert.ok(!usesBooktabs('% \\usepackage{booktabs}\n\\usepackage{graphicx}'));
  assert.ok(!usesBooktabs('\\usepackage{mybooktabsstyle}'));
  assert.ok(usesBooktabs('50\\% \\usepackage{booktabs}'));
});
