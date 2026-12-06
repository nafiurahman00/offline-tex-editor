// A table copied from a spreadsheet (Excel, LibreOffice Calc, Google Sheets) or a web page, as a LaTeX tabular.
// Pure functions, tested with `node --test tests/`.

// Rows of cells from tab-separated text. Spreadsheets quote a cell that holds a tab, a line break or a quote, and
// double the quotes inside it.
export function parseCells(text) {
  const rows = [];
  let row = [], cell = '', i = 0;
  const s = text.replace(/\r\n?/g, '\n');
  while (i < s.length) {
    if (cell === '' && s[i] === '"') {
      let j = i + 1, quoted = '';
      for (; j < s.length; j++) {
        if (s[j] === '"' && s[j + 1] === '"') { quoted += '"'; j++; }
        else if (s[j] === '"') break;
        else quoted += s[j];
      }
      if (j < s.length && (j + 1 === s.length || s[j + 1] === '\t' || s[j + 1] === '\n')) {
        cell = quoted; i = j + 1; continue;
      }
    }
    if (s[i] === '\t') { row.push(cell); cell = ''; }
    else if (s[i] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += s[i];
    i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// The layout of the table in the clipboard's HTML: the number of cells in each row, and whether a cell spans several
// rows or columns; null unless there is exactly one table. `doc` comes from DOMParser, so the HTML never becomes part
// of the page, runs no scripts and loads nothing.
export function tableShape(doc) {
  const tables = doc.querySelectorAll('table');
  if (tables.length !== 1) return null;
  const rows = [...tables[0].rows];
  return { cells: rows.map(r => r.cells.length), merged: rows.some(r => [...r.cells].some(c => c.colSpan > 1 || c.rowSpan > 1)) };
}

// The rows to paste as a table, or null to paste the text as it is. Only a copied table counts: one table in the
// clipboard's HTML (`shape`, from tableShape) with no merged cells, at least two columns, and the same rows and cells
// as the tab-separated text.
export function tableRows(text, shape) {
  if (!text || !shape || shape.merged) return null;
  const rows = parseCells(text);
  const n = rows[0]?.length || 0;
  if (n < 2 || rows.length !== shape.cells.length || rows.some((r, i) => r.length !== n || shape.cells[i] !== n)) return null;
  return rows.map(r => r.map(c => c.replace(/\s+/g, ' ').trim()));
}

const SPECIAL = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#',
                  '_': '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
export const escapeTex = s => s.replace(/[\\{}&%$#_~^]/g, c => SPECIAL[c]);
const NUMBER = /^[-+−]?(\d[\d,]*(\.\d*)?|\.\d+)(e[-+]?\d+)?%?$/i;

// \begin{tabular}...\end{tabular}: the first row is the header; columns of numbers are right-aligned.
// With booktabs, \toprule, \midrule and \bottomrule; otherwise \hline.
export function tabular(rows, booktabs = false) {
  const body = rows.slice(1), n = rows[0].length;
  const spec = Array.from({ length: n }, (_, k) => {
    const cells = body.map(r => r[k]).filter(Boolean);
    return cells.length && cells.every(c => NUMBER.test(c)) ? 'r' : 'l';
  }).join('');
  const line = r => r.map(escapeTex).join(' & ') + ' \\\\';
  const [top, mid, bottom] = booktabs ? ['\\toprule', '\\midrule', '\\bottomrule'] : ['\\hline', '\\hline', '\\hline'];
  return [`\\begin{tabular}{${spec}}`, top, line(rows[0]), ...(body.length ? [mid] : []), ...body.map(line), bottom,
          '\\end{tabular}'].join('\n');
}

// Whether a document's source loads booktabs (outside comments).
export function usesBooktabs(source) {
  const code = source.replace(/(^|[^\\])%.*$/gm, '$1');
  return /\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bbooktabs\b[^}]*\}/.test(code);
}
