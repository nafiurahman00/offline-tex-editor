// Tests for finding the math at the cursor (offline_tex_editor/static/math.js). Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mathAt, katexSource, KATEX_OPTIONS } from '../offline_tex_editor/static/math.js';

// The math at the | in the text, as [tex, display, env], or null.
function at(marked) {
  const pos = marked.indexOf('|'), m = mathAt(marked.replace('|', ''), pos);
  return m && [m.tex, m.display, m.env];
}

test('inline and display delimiters', () => {
  assert.deepEqual(at('Let $x^|2$ be'), ['x^2', false, null]);
  assert.deepEqual(at('Let |$x$ be'), ['x', false, null]);            // on a delimiter counts too
  assert.deepEqual(at('Let $x$| be'), ['x', false, null]);
  assert.deepEqual(at('so $$a+|b$$ holds'), ['a+b', true, null]);
  assert.deepEqual(at('\\(\\alpha|\\)'), ['\\alpha', false, null]);
  assert.deepEqual(at('\\[ \\sum_i |x_i \\]'), [' \\sum_i x_i ', true, null]);
  assert.deepEqual(at('$a$ and $b|$'), ['b', false, null]);
});

test('outside math, escaped dollars and comments', () => {
  assert.equal(at('Let $x$ be| real'), null);
  assert.equal(at('It costs \\$5 and \\$|6.'), null);
  assert.deepEqual(at('It costs \\$5 and $y|$'), ['y', false, null]);
  assert.equal(at('% a $comment| with $ signs\nText'), null);
  assert.deepEqual(at('% $ in a comment\n$z|$'), ['z', false, null]);
  assert.deepEqual(at('$a % note $\n+ b|$'), ['a % note $\n+ b', false, null]);   // a % comment inside math
});

test('environments', () => {
  assert.deepEqual(at('\\begin{equation}\n  E = m|c^2 \\label{eq:e}\n\\end{equation}'),
    ['\n  E = mc^2 \\label{eq:e}\n', true, 'equation']);
  assert.deepEqual(at('\\begin{align*} a &= |b \\\\ c &= d \\end{align*}'), [' a &= b \\\\ c &= d ', true, 'align*']);
  assert.equal(at('\\begin{itemize}\\item the |list\\end{itemize}'), null);
  assert.equal(at('\\begin{verbatim}$x| = 1$\\end{verbatim} text'), null);
  assert.deepEqual(at('\\begin{verbatim}$\\end{verbatim} $y|$'), ['y', false, null]);
});

test('math does not continue past a blank line, or before it is closed', () => {
  assert.equal(at('Price: $5.\n\nNew paragraph | here'), null);
  assert.equal(at('Typing $x^|2 and more'), null);
  assert.deepEqual(at('First $a$.\n  \nSecond $b|$'), ['b', false, null]);
});

test('the source KaTeX draws', () => {
  assert.equal(katexSource({ tex: ' E = mc^2 \\label{eq:e} ', env: 'equation' }), 'E = mc^2');
  assert.equal(katexSource({ tex: 'a &= b \\nonumber \\\\ c &= d \\tag{3}', env: 'align' }),
    '\\begin{aligned}a &= b  \\\\ c &= d \\end{aligned}');
  assert.equal(katexSource({ tex: '{2} a &= b & c &= d', env: 'alignat*' }), '\\begin{alignedat}{2} a &= b & c &= d\\end{alignedat}');
  assert.equal(katexSource({ tex: 'x \\\\ y', env: 'gather' }), '\\begin{gathered}x \\\\ y\\end{gathered}');
  assert.equal(katexSource({ tex: '\\notag x \\notagged', env: null }), 'x \\notagged');
});

test('KaTeX runs untrusted, with macro expansion and sizes bounded, and never throws', () => {
  assert.equal(KATEX_OPTIONS.trust, false);
  assert.equal(KATEX_OPTIONS.throwOnError, false);
  assert.ok(Number.isFinite(KATEX_OPTIONS.maxExpand) && KATEX_OPTIONS.maxExpand <= 1000);
  assert.ok(Number.isFinite(KATEX_OPTIONS.maxSize));
  assert.ok(Object.isFrozen(KATEX_OPTIONS));
});
