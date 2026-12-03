// Tests for pasting a copied table as a tabular (offline_tex_editor/static/table.js). Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCells, tableRows, tabular, escapeTex, usesBooktabs } from '../offline_tex_editor/static/table.js';

const HTML = '<table><tr><td>a</td></tr></table>';

test('tab-separated cells, as spreadsheets copy them', () => {
  assert.deepEqual(parseCells('Model\tScore\r\nA\t0.91\r\nB\t0.87\r\n'), [['Model', 'Score'], ['A', '0.91'], ['B', '0.87']]);
  assert.deepEqual(parseCells('a\tb\nc\td'), [['a', 'b'], ['c', 'd']]);   // Google Sheets: no line break at the end
  assert.deepEqual(parseCells('a\t\n\tb'), [['a', ''], ['', 'b']]);      // empty cells
});

test('quoted cells hold tabs, line breaks and quotes', () => {
  assert.deepEqual(parseCells('"two\nlines"\t"say ""hi"""\nx\t"a\tb"'), [['two\nlines', 'say "hi"'], ['x', 'a\tb']]);
  assert.deepEqual(parseCells('"quoted" word\tb'), [['"quoted" word', 'b']]);   // not a quoted cell after all
});

test('only a copied table, with two or more columns and the same number of cells in each row, counts', () => {
  assert.deepEqual(tableRows('a\tb\nc\td\n', HTML), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(tableRows('a\tb', '<TABLE border=1>'), [['a', 'b']]);   // a single row
  assert.equal(tableRows('a\tb\nc\td', ''), null);                  // tabs in plain text, such as code
  assert.equal(tableRows('a\tb\nc\td', '<p>a b</p>'), null);
  assert.equal(tableRows('a\nb\nc', HTML), null);                   // one column
  assert.equal(tableRows('Intro text\na\tb\nc\td', HTML), null);    // a table with text around it
  assert.equal(tableRows('', HTML), null);
  assert.deepEqual(tableRows('"two\nlines"\t b  \nc\td', HTML), [['two lines', 'b'], ['c', 'd']]);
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
