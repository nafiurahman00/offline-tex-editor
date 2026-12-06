// Reading the compiled PDF for the checks before submitting. Pure functions, tested with `node --test tests/`.

// The lines of a page, from pdf.js text items ({ str, hasEOL }).
export function pageLines(items) {
  const lines = [];
  let cur = '';
  for (const it of items) { cur += it.str; if (it.hasEOL) { lines.push(cur); cur = ''; } }
  if (cur) lines.push(cur);
  return lines;
}

// The page (from 1) where the list of references starts: the first line reading References or Bibliography, as
// a heading (with or without a section number, in small capitals split into pieces, …), or null.
export function referencesPage(pages) {
  const heading = /^(?:\d+\.?|[IVX]+\.)?(?:references|bibliography|literaturverzeichnis|workscited)$/i;
  const i = pages.findIndex(lines => lines.some(l => heading.test(l.replace(/\s+/g, ''))));
  return i < 0 ? null : i + 1;
}
