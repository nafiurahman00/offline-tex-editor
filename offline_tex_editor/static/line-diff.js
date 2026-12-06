// Line hunks for an inline review. Bound Myers' trace so unrelated large files
// fall back to one replacement instead of blocking the editor or exhausting memory.
export function lineDiff(before, after) {
  let start = 0, endA = before.length, endB = after.length;
  while (start < endA && start < endB && before[start] === after[start]) start++;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return [];
  const a = before.slice(start, endA), b = after.slice(start, endB);
  const fallback = () => [{ from: start, to: endA, lines: b }];
  if (!a.length || !b.length) return fallback();
  let frontier = new Map([[1, 0]]), cells = 0;
  const trace = [];
  for (let d = 0; d <= a.length + b.length; d++) {
    if ((cells += frontier.size) > 250000) return fallback();
    trace.push(new Map(frontier));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (frontier.get(k - 1) ?? -1) < (frontier.get(k + 1) ?? -1))
        ? frontier.get(k + 1) : frontier.get(k - 1) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) { x++; y++; }
      frontier.set(k, x);
      if (x < a.length || y < b.length) continue;
      const edits = [];
      for (let depth = d; depth >= 0; depth--) {
        const v = trace[depth], diagonal = x - y;
        const prevK = diagonal === -depth || (diagonal !== depth && (v.get(diagonal - 1) ?? -1) < (v.get(diagonal + 1) ?? -1))
          ? diagonal + 1 : diagonal - 1;
        const prevX = v.get(prevK), prevY = prevX - prevK;
        while (x > prevX && y > prevY) { edits.push(['equal']); x--; y--; }
        if (depth) {
          if (x === prevX) edits.push(['add', b[--y]]);
          else { edits.push(['delete']); x--; }
        }
      }
      const hunks = [];
      let line = start, hunk = null;
      for (const [kind, text] of edits.reverse()) {
        if (kind === 'equal') { line++; hunk = null; continue; }
        if (!hunk) { hunk = { from: line, to: line, lines: [] }; hunks.push(hunk); }
        if (kind === 'delete') hunk.to = ++line;
        else hunk.lines.push(text);
      }
      return hunks;
    }
  }
  return fallback();
}

// Refine changed lines into changed words. Keep source offsets in UTF-16, as
// CodeMirror does, and retain whitespace and newlines exactly for the preview.
export function textDiff(before, after) {
  const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
  const words = text => text.match(/\\[A-Za-z@]+|[\p{L}\p{N}_]+|[^\S\n]+|\n|[^\p{L}\p{N}_\s]/gu) || [];
  const offsets = parts => {
    const result = [0];
    for (const part of parts) result.push(result[result.length - 1] + part.length);
    return result;
  };
  const a = lines(before), b = lines(after), starts = offsets(a), edits = [];
  for (const h of lineDiff(a, b)) {
    const oldWords = words(a.slice(h.from, h.to).join(''));
    const newWords = words(h.lines.join('')), positions = offsets(oldWords);
    for (const w of lineDiff(oldWords, newWords)) edits.push({
      from: starts[h.from] + positions[w.from], to: starts[h.from] + positions[w.to], text: w.lines.join(''),
    });
  }
  return edits;
}
