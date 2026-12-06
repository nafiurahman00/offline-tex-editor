// Finding the math around the cursor, and the source KaTeX can draw from it. Pure functions, tested with
// `node --test tests/`.

// Display environments, and the KaTeX environment their lines go in ('' for none).
const MATH_ENVS = {
  equation: '', 'equation*': '', displaymath: '', math: '',
  align: 'aligned', 'align*': 'aligned', flalign: 'aligned', 'flalign*': 'aligned', eqnarray: 'aligned',
  'eqnarray*': 'aligned', gather: 'gathered', 'gather*': 'gathered', multline: 'gathered', 'multline*': 'gathered',
  alignat: 'alignedat', 'alignat*': 'alignedat',
};
// How KaTeX draws a preview. trust: false keeps \href, \url, \includegraphics and \htmlClass from doing anything;
// maxExpand stops a macro that expands forever, such as \def\a{\a\a}; maxSize caps \rule and spacing sizes (em).
// Errors are drawn in red instead of thrown, so a formula that cannot be previewed never stops the editor.
export const KATEX_OPTIONS = Object.freeze({ throwOnError: false, errorColor: '#cc0000', trust: false, maxExpand: 1000,
                                            maxSize: 50, strict: 'ignore' });

const VERBATIM = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'comment']);

// Index just past `close` from i on, skipping escaped characters and comments, or -1 before `end`.
function closing(text, i, close, end) {
  while (i < end) {
    if (text.startsWith(close, i)) return i + close.length;
    if (text[i] === '\\') i += 2;
    else if (text[i] === '%') { const nl = text.indexOf('\n', i); i = nl < 0 ? end : nl + 1; }
    else i++;
  }
  return -1;
}

// The math that contains index `pos` of `text`, or null: { from, to, tex, display, env }, where from and to include
// the delimiters. Math cannot span a blank line, so only the paragraph around `pos` is read.
export function mathAt(text, pos) {
  const blank = /\n[ \t]*\n/g;
  let start = 0, m;
  while ((m = blank.exec(text)) && m.index < pos) start = m.index + m[0].length;
  blank.lastIndex = pos;
  const next = blank.exec(text), end = next ? next.index : text.length;
  for (let i = start; i < end;) {
    const c = text[i];
    let open = null;
    if (c === '%') { const nl = text.indexOf('\n', i); i = nl < 0 ? end : nl + 1; continue; }
    if (c === '$') open = text[i + 1] === '$' ? ['$$', '$$', true, null] : ['$', '$', false, null];
    else if (c === '\\') {
      const env = /^\\begin\s*\{([^}]*)\}/.exec(text.slice(i, i + 40));
      if (text[i + 1] === '(') open = ['\\(', '\\)', false, null];
      else if (text[i + 1] === '[') open = ['\\[', '\\]', true, null];
      else if (env && env[1] in MATH_ENVS) open = [env[0], `\\end{${env[1]}}`, true, env[1]];
      else if (env && VERBATIM.has(env[1])) {
        const to = closing(text, i + env[0].length, `\\end{${env[1]}}`, end);
        i = to < 0 ? end : to; continue;
      } else { i += 2; continue; }
    } else { i++; continue; }
    const [delim, close, display, envName] = open, inside = i + delim.length;
    const to = closing(text, inside, close, end);
    if (to < 0) return null;   // not closed yet: the rest of the paragraph would be read as math
    if (pos >= i && pos <= to) return { from: i, to, tex: text.slice(inside, to - close.length), display, env: envName };
    i = to;
  }
  return null;
}

// What KaTeX draws: without \label, \nonumber and \notag, and the lines of align and the like in aligned,
// gathered or alignedat.
export function katexSource({ tex, env }) {
  let s = tex.replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(?:nonumber|notag)(?![A-Za-z])/g, '');
  const inner = MATH_ENVS[env];
  if (inner) {
    s = s.replace(/\\tag\*?\s*\{[^}]*\}/g, '');
    if (inner === 'alignedat') {
      const cols = /^\s*\{(\d+)\}/.exec(s);
      s = `\\begin{alignedat}{${cols ? cols[1] : 1}}${cols ? s.slice(cols[0].length) : s}\\end{alignedat}`;
    } else s = `\\begin{${inner}}${s}\\end{${inner}}`;
  }
  return s.trim();
}
