'use strict';

const host = window.chrome && window.chrome.webview;
const post = (message) => { if (host) host.postMessage(message); };
const $ = (selector) => document.querySelector(selector);

const editor = $('#editor');
const preview = $('#preview');
const stage = $('#stage');
const statusLine = $('#status');
const docName = $('#doc-name');
const menu = $('#eqmenu');
const macrosBox = $('#macros');

const state = { theme: 'light', fontSize: 20, macros: '', split: 0.5, layout: 'auto', showFiles: true };
const PNG_SCALE = 4;           // image pixels per screen pixel in exported PNGs
const EXPORT_COLOR = '#000000';
let currentName = 'Untitled';
let inputFiles = {};          // the other .tex files of the open file's folder (its project), by relative path
let projectName = '';         // the open project, '' outside a project
let mainText = null;          // the main file from disk while another project file is edited; null otherwise
let editingRel = '';          // the edited file's path relative to the main file's folder
let mainName = '';            // the main file's name, for the status line
let selected = null;           // the mjx-container whose menu is open
let rendering = false;
let renderAgain = false;
let renderTimer = 0;
let settingsTimer = 0;

const SAMPLE = String.raw`\section{LaTeX Renderer}
Type LaTeX on the left. Inline math such as $e^{i\pi} + 1 = 0$ or \(\alpha \in \R\) sits in the text;
display math gets its own line:
$$\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}$$

\subsection{Aligned equations}
\begin{align}
  \nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \label{eq:gauss} \\
  \nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{align}
Equation \eqref{eq:gauss} is Gauss's law.

\subsection{Matrices and cases}
$$A = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}, \qquad
|x| = \begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}$$

% Lines starting with % are comments. \R comes from the Macros panel.
Click any equation to copy it as LaTeX, MathML, SVG or an image.`;

const SNIPPETS = [
  ['Fraction', '\\frac{a}{b}'],
  ['Square root', '\\sqrt{x}'],
  ['Sum', '\\sum_{i=1}^{n} '],
  ['Integral', '\\int_{a}^{b} f(x)\\,dx'],
  ['Limit', '\\lim_{x \\to 0} '],
  ['Display math', '$$\n\n$$'],
  ['Equation', '\\begin{equation}\n\n\\end{equation}'],
  ['Align', '\\begin{align}\n  a &= b \\\\\n  c &= d\n\\end{align}'],
  ['Matrix', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'],
  ['Cases', '\\begin{cases} a & x > 0 \\\\ b & \\text{otherwise} \\end{cases}'],
  ['Greek: alpha … omega', '\\alpha \\beta \\gamma \\delta \\epsilon \\theta \\lambda \\mu \\pi \\sigma \\phi \\omega'],
  ['Bold vector', '\\mathbf{v}'],
  ['Partial derivative', '\\frac{\\partial f}{\\partial x}'],
  ['TikZ picture', '\\begin{tikzpicture}\n  \\draw[->] (-0.5,0) -- (3,0) node[right] {$x$};\n' +
    '  \\draw[->] (0,-0.5) -- (0,2.5) node[above] {$y$};\n  \\draw[thick, blue] (0,0) .. controls (1,2) and (2,0) .. (2.8,2);\n' +
    '  \\fill[red] (1.5,1) circle (2pt) node[above left] {$P$};\n\\end{tikzpicture}'],
];

// Official author kits. A template is offered only until its submission deadline (end of that day,
// Anywhere on Earth = UTC-12); estimated dates are marked. Checked 2026-11-05 against the venues' sites:
// passed and therefore left out: AAAI-27 (2026-07-28), ICLR 2027 (2026-09-25), EACL/NAACL 2027 ARR (Oct 2026).
// Not yet published: ICML 2027 (deadline about 2027-01-22), NeurIPS 2027. Add them here once their kits are out.
const TEMPLATES = [
  {
    name: 'CVPR 2027', about: 'Computer vision · official CVPR author kit (main.tex)',
    deadline: '2026-11-16', estimated: false,
    url: 'https://github.com/cvpr-org/author-kit/archive/refs/heads/main.zip', main: 'main.tex',
  },
  {
    name: 'IJCAI-27', about: 'Artificial intelligence · official IJCAI-27 formatting kit',
    deadline: '2027-01-15', estimated: true,
    url: 'https://ijcai.org/sites/default/files/Guidelines/FormattingGuidelines-IJCAI-27.zip', main: 'ijcai27.tex',
  },
  {
    name: 'ACL 2027 (ARR)', about: 'NLP · *ACL style (ACL, EMNLP, NAACL via ACL Rolling Review)',
    deadline: '2027-01-31', estimated: true,
    url: 'https://github.com/acl-org/acl-style-files/archive/refs/heads/master.zip', main: 'acl_latex.tex',
  },
  {
    name: 'TACL', about: 'Transactions of the ACL · journal, submissions on the 1st of every month',
    rolling: true,
    url: 'https://transacl.org/tacl-submission-templates/tacl2021v1-template.tex', main: '',
  },
];

// The moment a deadline day ends Anywhere on Earth (UTC-12), in ms.
function deadlineEnd(date) {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d + 1, 12);
}

// Rolling venues: the next 1st of a month that is still ahead.
function nextRolling(now) {
  const t = new Date(now);
  const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1));
  return first.toISOString().slice(0, 10);
}

function openTemplates(now = Date.now()) {
  return TEMPLATES
    .map((t) => ({ ...t, due: t.rolling ? nextRolling(now) : t.deadline }))
    .filter((t) => deadlineEnd(t.due) > now)
    .sort((a, b) => deadlineEnd(a.due) - deadlineEnd(b.due));
}

// ---------- rendering ----------

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ---------- LaTeX source to preview HTML ----------
// Math is left to MathJax. The text around it gets a light conversion: the document body (when there is a
// \begin{document}), title block, abstract, sections, lists, theorems, citations and text styles. Figures and
// tables become placeholders. \newcommand and similar definitions anywhere in the file are passed to MathJax.

const BLOCK = '\u0001';        // marks a line that is already HTML
const MATH_RE = new RegExp(String.raw`\\begin\{((?:equation|align|gather|multline|eqnarray|alignat|flalign)\*?)\}[\s\S]*?\\end\{\1\}` +
  String.raw`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?:\\.|[^$\\])+?\$`, 'g');
const DROP_WITH_ARGS = ['vspace', 'hspace', 'setlength', 'addtolength', 'setcounter', 'includegraphics', 'bibliographystyle',
  'pagestyle', 'thispagestyle', 'usepackage', 'RequirePackage', 'documentclass', 'newtheorem', 'definecolor', 'hypersetup',
  'graphicspath', 'captionsetup', 'addbibresource', 'input', 'include', 'label', 'thanks', 'pdfinfo', 'newenvironment',
  'renewenvironment', 'newcounter', 'theoremstyle', 'crefname', 'Crefname', 'acmConference', 'copyrightyear', 'acmYear',
  'IEEEoverridecommandlockouts', 'linenumbers', 'nocite', 'markboth', 'IEEEpeerreviewmaketitle', 'keywords', 'vskip', 'kern'];
const THEOREMS = ['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'remark', 'example', 'proof', 'claim',
  'conjecture', 'assumption', 'hypothesis', 'note', 'observation'];

function stripComments(source) {
  return source
    .split(/\r?\n/)
    .filter((line) => !/^\s*%/.test(line))               // a comment line does not end a paragraph
    .map((line) => line.replace(/(^|[^\\])%.*$/, '$1'))
    .join('\n');
}

// The {...} group starting at index i (after optional spaces): { text, end } or null.
function readGroup(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (text[j] === '{') depth++;
    else if (text[j] === '}' && --depth === 0) return { text: text.slice(i + 1, j), end: j + 1 };
  }
  return null;
}

function readOptional(text, i) {
  const m = /^\s*\[[^\]]*\]/.exec(text.slice(i));
  return m ? { text: m[0].trim().slice(1, -1), end: i + m[0].length } : null;
}

// Replaces \name[opt]{a}{b}... with replace(args, opt); count is the number of {} arguments read.
function replaceCommand(text, name, count, replace) {
  const re = new RegExp(String.raw`\\${name}(?![a-zA-Z@])\*?`, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    let j = re.lastIndex;
    const opt = readOptional(text, j);
    if (opt) j = opt.end;
    const args = [];
    for (let k = 0; k < count; k++) {
      const g = readGroup(text, j);
      if (!g) break;
      args.push(g.text);
      j = g.end;
    }
    if (args.length < count) continue;
    out += text.slice(last, m.index) + replace(args, opt ? opt.text : null);
    last = j;
    re.lastIndex = j;
  }
  return out + text.slice(last);
}

// Removes \name with all its [..] and {..} arguments.
function dropCommand(text, name) {
  const re = new RegExp(String.raw`\\${name}(?![a-zA-Z@])\*?`, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    let j = re.lastIndex;
    for (;;) {
      const opt = readOptional(text, j);
      if (opt) { j = opt.end; continue; }
      const g = readGroup(text, j);
      if (g && !/\n\s*\n/.test(text.slice(j, g.end))) { j = g.end; continue; }
      break;
    }
    out += text.slice(last, m.index);
    last = j;
    re.lastIndex = j;
  }
  return out + text.slice(last);
}

// Pulls \newcommand, \renewcommand, \providecommand, \DeclareMathOperator and \def out of the source.
function extractDefinitions(source) {
  const defs = [];
  const re = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|def)(\*?)(?![a-zA-Z@])/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(source))) {
    let j = re.lastIndex;
    let name;
    const group = readGroup(source, j);
    if (group) { name = group.text.trim(); j = group.end; }
    else {
      const n = /^\s*(\\(?:[a-zA-Z@]+|.))/.exec(source.slice(j));
      if (!n) continue;
      name = n[1];
      j += n[0].length;
    }
    let params = '';
    if (m[1] === 'def') {
      params = /^[^{]*/.exec(source.slice(j))[0];
      if (params.length > 30) continue;
      j += params.length;
    } else {
      for (let k = 0; k < 2; k++) {
        const opt = readOptional(source, j);
        if (!opt) break;
        params += `[${opt.text}]`;
        j = opt.end;
      }
    }
    const body = readGroup(source, j);
    if (!body || !name.startsWith('\\')) continue;
    if (m[1] === 'DeclareMathOperator') defs.push(`\\DeclareMathOperator${m[2]}{${name}}{${body.text}}`);
    else if (m[1] === 'def') defs.push(`\\def${name}${params}{${body.text}}`);
    else defs.push(`\\newcommand{${name}}${params}{${body.text}}`);
    out += source.slice(last, m.index);
    last = body.end;
    re.lastIndex = body.end;
  }
  return { defs, rest: out + source.slice(last) };
}

// The text with \input{...}, \include{...} and \subfile{...} replaced by those files of the project, as TeX
// would read them (paths relative to the main file's folder, ".tex" optional; a subfile contributes its body).
function withInputs(source, files = inputFiles, depth = 0) {
  const text = stripComments(source);
  if (depth > 8 || !Object.keys(files).length) return text;
  return text.replace(/\\(input|include|subfile)\s*\{([^}]+)\}/g, (all, kind, target) => {
    const path = target.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    const found = [path, path + '.tex'].find((p) => typeof files[p] === 'string');
    if (!found) return all;
    let inner = files[found];
    const begin = inner.search(/\\begin\{document\}/);
    if (kind === 'subfile' && begin >= 0) {
      inner = inner.slice(begin + '\\begin{document}'.length);
      const end = inner.search(/\\end\{document\}/);
      if (end >= 0) inner = inner.slice(0, end);
    }
    return (kind === 'include' ? '\n\n' : '') + withInputs(inner, files, depth + 1) + (kind === 'include' ? '\n\n' : '');
  });
}

// What the preview shows: the main file with its inputs. While another file of the project is being edited,
// that is the main file from disk with the edited file put in, as the editor has it.
function fullSource() {
  if (mainText === null) return withInputs(editor.value);
  return withInputs(mainText, editingRel ? { ...inputFiles, [editingRel]: editor.value } : inputFiles);
}

const TIKZ_BEGIN_RE = /\\begin\{(?:tikzpicture|tikzcd)\}/g;
const TIKZ_RE = /\\begin\{(tikzpicture|tikzcd)\}[\s\S]*?\\end\{\1\}/g;

// The document's TikZ pictures, with what TikZJax needs to compile each one on its own: the TikZ libraries
// and packages the preamble loads, its \tikzset/\pgfplotsset/colours, and the definitions a picture uses.
// Mirrors convertSource (comments, definitions and math taken out first), so the numbering matches the preview.
function extractTikz(source) {
  const { defs, rest } = extractDefinitions(stripComments(source));
  const math = [];
  const text = rest.replace(MATH_RE, (m) => { math.push(m); return `\u0000${math.length - 1}\u0000`; });
  const restore = (s) => s.replace(/\u0000(\d+)\u0000/g, (m, n) => math[+n]);
  let front = '';
  let body = text;
  const start = text.search(/\\begin\{document\}/);
  if (start >= 0) {
    front = restore(text.slice(0, start));
    body = text.slice(start);
  }

  const libraries = new Set();
  for (const m of front.matchAll(/\\usetikzlibrary\{([^}]*)\}/g)) {
    for (const name of m[1].split(',')) if (name.trim()) libraries.add(name.trim());
  }
  const packages = {};
  for (const m of front.matchAll(/\\usepackage(?:\[([^\]]*)\])?\{([^}]*)\}/g)) {
    for (const name of m[2].split(',').map((s) => s.trim())) {
      if (TIKZJAX_PACKAGES.has(name)) packages[name] = name === 'pgfplots' ? '' : (m[1] || '');
    }
  }
  const preamble = [];
  const keep = (name, count) => {
    replaceCommand(front, name, count, (args) => {
      preamble.push(`\\${name}` + args.map((a) => `{${a}}`).join(''));
      return '';
    });
  };
  keep('tikzset', 1);
  keep('pgfplotsset', 1);
  keep('definecolor', 3);
  keep('colorlet', 2);

  const pictures = [];
  for (const m of body.matchAll(TIKZ_RE)) {
    const code = restore(m[0]);
    const own = { ...packages };
    if (m[1] === 'tikzcd') own['tikz-cd'] = '';
    if (/\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis)\}|\\addplot/.test(code)) own.pgfplots = '';
    // Definitions the picture uses, directly or through another definition.
    const used = [];
    let scan = code;
    for (let round = 0; round < 3; round++) {
      for (const def of defs) {
        const name = /^\\(?:newcommand\{|def|DeclareMathOperator\*?\{)(\\[A-Za-z@]+)/.exec(def);
        if (name && !used.includes(def) && new RegExp(name[1].replace(/\\/g, '\\\\') + '(?![A-Za-z@])').test(scan)) {
          used.push(def);
          scan += def;
        }
      }
    }
    if (/\\(?:DeclareMathOperator|operatorname|text|boldsymbol|mathbb|mathfrak)(?![A-Za-z])/.test(scan)) {
      own.amsmath = '';
      own.amssymb = '';
    }
    pictures.push({
      code,
      packages: own,
      libraries: [...libraries],
      preamble: [...preamble, ...used].join('\n'),
    });
  }
  return pictures;
}

// The packages TikZJax ships; others cannot be loaded in it.
const TIKZJAX_PACKAGES = new Set(['amsbsy', 'amsfonts', 'amsgen', 'amsmath', 'amsopn', 'amssymb', 'amstext',
  'array', 'etoolbox', 'hf-tikz', 'pgfplots', 'tikz-3dplot', 'tikz-cd', 'xparse']);

const block = (html) => `\n${BLOCK}${html}\n`;
const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function convertStructure(h, meta) {
  // Number the TikZ pictures in source order, as extractTikz does, so a placeholder opens its picture.
  let tikzCount = 0;
  h = h.replace(TIKZ_BEGIN_RE, (all) => `${all}\\tikzindex{${tikzCount++}}`);
  const tikzOf = (text) => { const m = /\\tikzindex\{(\d+)\}/.exec(text); return m ? +m[1] : -1; };
  const floatDiv = (text, tikz) => tikz < 0
    ? `<div class="float">[${text}]</div>`
    : `<div class="float tikz-link" data-tikz="${tikz}" title="Open in the TikZ viewer">[${text}] · TikZ, click to view</div>`;

  h = h.replace(/\\begin\{(figure|table|wrapfigure|algorithm|sidewaystable)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g, (all, kind, star, inner) => {
    let caption = '';
    replaceCommand(inner, 'caption', 1, (args) => { caption = args[0]; return ''; });
    const label = kind === 'algorithm' ? 'Algorithm' : kind.includes('table') ? 'Table' : 'Figure';
    return block(floatDiv(`${label}${caption ? ': ' : ''}${caption}`, tikzOf(inner)));
  });
  h = replaceCommand(h, 'captionof', 2, (args) =>
    block(`<div class="float">[${capital(args[0].trim())}: ${args[1]}]</div>`));
  h = h.replace(/\\begin\{(tabular[x*]?|tikzpicture|tikzcd|lstlisting|verbatim)\}[\s\S]*?\\end\{\1\}/g,
    (all, kind) => block(kind.startsWith('tikz')
      ? floatDiv(`TikZ picture ${tikzOf(all) + 1}`, tikzOf(all))
      : `<div class="float">[${kind.startsWith('tab') ? 'table' : kind}]</div>`));

  h = h.replace(/\\maketitle/, () => block(
    '<header class="doc-title">' +
    (meta.title ? `<h1>${meta.title}</h1>` : '') +
    (meta.author ? `<div class="authors">${meta.author.replace(/\\and\b/g, ' · ').replace(/\\\\/g, '<br>')}</div>` : '') +
    (meta.date ? `<div class="date">${meta.date}</div>` : '') + '</header>'));

  h = h.replace(/\\begin\{abstract\}/g, block('<div class="abstract"><strong>Abstract.</strong>'))
    .replace(/\\end\{abstract\}/g, block('</div>'));
  const theorems = new RegExp(String.raw`\\begin\{(${THEOREMS.join('|')})\*?\}(\[[^\]]*\])?`, 'g');
  h = h.replace(theorems, (all, kind, opt) => block(
    `<div class="thm"><strong>${capital(kind)}${opt ? ' (' + opt.slice(1, -1) + ')' : ''}.</strong>`));
  h = h.replace(new RegExp(String.raw`\\end\{(${THEOREMS.join('|')})\*?\}`, 'g'),
    (all, kind) => block(kind === 'proof' ? '<span class="qed">∎</span></div>' : '</div>'));

  h = h.replace(/\\begin\{itemize\}/g, block('<ul>')).replace(/\\end\{itemize\}/g, block('</ul>'))
    .replace(/\\begin\{enumerate\}(\[[^\]]*\])?/g, block('<ol>')).replace(/\\end\{enumerate\}/g, block('</ol>'))
    .replace(/\\begin\{description\}/g, block('<ul class="desc">')).replace(/\\end\{description\}/g, block('</ul>'));
  h = h.replace(/\\item(?![a-zA-Z@])\s*(\[[^\]]*\])?/g,
    (all, label) => block(label ? `<li><strong>${label.slice(1, -1)}</strong>` : '<li>'));

  h = h.replace(/\\begin\{thebibliography\}\{[^}]*\}/g, block('<h2>References</h2><ol class="bib">'))
    .replace(/\\end\{thebibliography\}/g, block('</ol>'))
    .replace(/\\bibitem(\[[^\]]*\])?\{[^}]*\}/g, block('<li>'));
  h = replaceCommand(h, 'bibliography', 1, () => block('<p class="note">[References come from the .bib file and are not shown]</p>'));
  h = replaceCommand(h, 'printbibliography', 0, () => block('<p class="note">[References are not shown]</p>'));

  h = h.replace(/\\begin\{(center|flushleft|flushright|quote|quotation)\}/g, (all, kind) => block(`<div class="${kind}">`))
    .replace(/\\end\{(center|flushleft|flushright|quote|quotation)\}/g, block('</div>'));

  const headings = { chapter: 'h2', section: 'h2', subsection: 'h3', subsubsection: 'h4' };
  for (const [name, tag] of Object.entries(headings)) {
    h = replaceCommand(h, name, 1, (args) => block(`<${tag}>${args[0]}</${tag}>`));
  }
  h = replaceCommand(h, 'paragraph', 1, (args) => `<strong>${args[0]}.</strong> `);
  h = replaceCommand(h, 'appendix', 0, () => block('<hr>'));
  h = h.replace(/\\(?:begin|end)\{[a-zA-Z*]+\}(\{[^}]*\})?/g, '');     // any other environment: keep its text
  return h;
}

function convertInline(h, mathLabels = new Set()) {
  // \ref/\eqref to an equation label stay for MathJax to number; other references show their key.
  for (const name of ['ref', 'eqref', 'cref', 'Cref', 'autoref', 'pageref', 'nameref']) {
    h = replaceCommand(h, name, 1, (args) => {
      const key = args[0].trim();
      if ((name === 'ref' || name === 'eqref') && mathLabels.has(key)) return `\\${name}{${key}}`;
      return `<span class="cite">[${key}]</span>`;
    });
  }
  for (const name of ['textcolor', 'colorbox']) h = replaceCommand(h, name, 2, (args) => args[1]);
  h = replaceCommand(h, 'fcolorbox', 3, (args) => args[2]);
  h = dropCommand(h, 'color');
  for (const name of DROP_WITH_ARGS) h = dropCommand(h, name);
  const styles = [['textbf', 'strong'], ['textit', 'em'], ['emph', 'em'], ['textsl', 'em'], ['texttt', 'code'],
    ['underline', 'u'], ['textsc', 'span class="sc"'], ['textsuperscript', 'sup'], ['textsubscript', 'sub']];
  for (let pass = 0; pass < 3; pass++) {             // nested styles, inside out
    for (const [name, tag] of styles) {
      h = replaceCommand(h, name, 1, (args) => `<${tag}>${args[0]}</${tag.split(' ')[0]}>`);
    }
  }
  h = replaceCommand(h, 'href', 2, (args) => `<a href="${args[0]}" target="_blank">${args[1]}</a>`);
  h = replaceCommand(h, 'url', 1, (args) => `<a href="${args[0]}" target="_blank">${args[0]}</a>`);
  h = replaceCommand(h, 'footnote', 1, (args) => `<span class="fn"> (${args[0]})</span>`);
  for (const name of ['cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'autocite']) {
    h = replaceCommand(h, name, 1, (args) => `<span class="cite">[${args[0].split(',').map((s) => s.trim()).join(', ')}]</span>`);
  }
  h = h.replace(/\\(LaTeX|TeX)\b\\?/g, '$1')
    .replace(/\\(ldots|dots)\b/g, '…')
    .replace(/\\\\(\[[^\]]*\])?/g, '<br>')
    .replace(/\\&amp;/g, '&amp;')
    .replace(/\\([%#_{}])/g, '$1')
    .replace(/---/g, '—').replace(/--/g, '–')
    .replace(/``/g, '“').replace(/''/g, '”')
    .replace(/~/g, '&nbsp;');
  // \ref and \eqref stay for MathJax; every other command is dropped and its {} kept as text.
  const refs = [];
  h = h.replace(/\\(?:eq)?ref\{[^}]*\}|\\\$/g, (m) => { refs.push(m); return `\u0002${refs.length - 1}\u0002`; });
  h = h.replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, '').replace(/\\[,;:! ]/g, ' ').replace(/[{}]/g, '');
  return h.replace(/\u0002(\d+)\u0002/g, (m, n) => refs[+n]);
}

function convertSource(source) {
  const { defs, rest } = extractDefinitions(stripComments(source));
  const math = [];
  let text = rest.replace(/\\(?:begin|end)\{subequations\}/g, '')
    .replace(MATH_RE, (m) => { math.push(m); return `\u0000${math.length - 1}\u0000`; });
  text = escapeHtml(text);

  let body = text;
  let front = '';
  const start = text.search(/\\begin\{document\}/);
  if (start >= 0) {
    front = text.slice(0, start);
    body = text.slice(start + '\\begin{document}'.length);
    const end = body.search(/\\end\{document\}/);
    if (end >= 0) body = body.slice(0, end);
  }
  const meta = {};
  for (const key of ['title', 'author', 'date']) {
    const take = (part) => replaceCommand(part, key, 1, (args) => { meta[key] = args[0]; return ''; });
    front = take(front);
    body = take(body);
  }
  if (meta.title && !/\\maketitle/.test(body)) body = '\\maketitle\n' + body;
  const mathLabels = new Set();
  for (const m of math) for (const l of m.matchAll(/\\label\{([^}]*)\}/g)) mathLabels.add(l[1].trim());
  for (const key of Object.keys(meta)) meta[key] = convertInline(meta[key], mathLabels).trim();

  const html = [];
  let paragraph = [];
  const flush = () => {
    const joined = paragraph.join('\n').trim();
    if (joined) html.push(`<p>${joined}</p>`);
    paragraph = [];
  };
  for (const line of convertInline(convertStructure(body, meta), mathLabels).split('\n')) {
    if (line.startsWith(BLOCK)) { flush(); html.push(line.slice(1)); }
    else if (!line.trim()) flush();
    else paragraph.push(line);
  }
  flush();
  const restored = html.join('\n').replace(/\u0000(\d+)\u0000/g, (m, n) => escapeHtml(math[+n]));
  return { html: restored, defs };
}

function scheduleRender(delay = 180) {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, delay);
}

async function render() {
  highlight();                               // the editor may have been filled without typing (open, load)
  if (!window.MathJax || !MathJax.startup || !MathJax.typesetPromise) {
    scheduleRender(100);
    return;
  }
  if (rendering) { renderAgain = true; return; }
  rendering = true;
  const started = performance.now();
  try {
    await MathJax.startup.promise;
    hideMenu();
    MathJax.texReset();                   // equation numbers and labels start over
    const macros = state.macros.trim();
    const source = fullSource();
    const doc = convertSource(source);
    updateTikzCount(source);
    // Each definition is its own hidden formula, so one bad definition does not lose the rest.
    const definitions = [macros, ...doc.defs].filter(Boolean)
      .map((def) => `\\(${escapeHtml(def)}\\)`).join(' ');
    const paged = isTwoColumn(source);
    stage.classList.toggle('paper', paged);      // typeset at the page's font, so formulas get its metrics
    stage.innerHTML =
      (definitions ? `<div class="macros" hidden>${definitions}</div>` : '') +
      (doc.html || '<p class="empty">Nothing to show yet.</p>');
    MathJax.typesetClear([preview]);
    await MathJax.typesetPromise([stage]);

    const macroErrors = macros ? stage.querySelectorAll('.macros mjx-container:first-child [data-mml-node="merror"]').length : 0;
    const hidden = stage.querySelectorAll('.macros mjx-container').length;
    const pageCount = paged ? paginate(stage) : 0;
    const scroll = preview.scrollTop;
    preview.classList.toggle('paged', paged);
    preview.replaceChildren(...stage.childNodes);
    if (paged) fitPages();
    preview.scrollTop = scroll;

    const errors = preview.querySelectorAll('[data-mml-node="merror"]').length -
      preview.querySelectorAll('.macros [data-mml-node="merror"]').length;
    const formulas = preview.querySelectorAll('mjx-container').length - hidden;
    const ms = Math.round(performance.now() - started);
    const pages = paged ? ` · two columns, ${pageCount} page${pageCount === 1 ? '' : 's'}` : '';
    setStatus(errors
      ? `${errors} error${errors > 1 ? 's' : ''} (shown in red) · ${formulas} formulas${pages} · ${ms} ms`
      : `${formulas} formula${formulas === 1 ? '' : 's'}${pages} · ${ms} ms`, errors > 0);
    $('#macros-status').textContent = macros
      ? (macroErrors ? 'The macros have an error.' : 'Macros OK.')
      : '';
  } catch (error) {
    setStatus('Could not render: ' + error.message, true);
  }
  rendering = false;
  if (renderAgain) { renderAgain = false; render(); }
}

// ---------- two-column pages ----------
// Two-column papers are shown as letter pages with two columns, as LaTeX sets them: the title spans the page,
// text flows down the left column, then the right, then the next page. Paragraphs and lists split across
// columns; formulas, headings' first lines and placeholders do not.

// Letter paper at 96 px per inch: 1 in top and bottom, 0.75 in sides, 0.33 in between the columns.
const PAGE = { width: 816, height: 1056, top: 96, bottom: 96, side: 72, gap: 32 };

// Venue styles that set two columns; IEEEtran and ACM's conference formats do too.
const TWO_COLUMN_STYLES = /^(acl|acl_natbib|naaclhlt\d*|emnlp\d*|eacl\d*|coling\d*|tacl\d*v?\d*|cvpr|iccv|wacv|ijcai\d*|aaai\d*|icml\d*|interspeech|icassp|spconf|sigir\d*|kdd\d*)$/i;

function isTwoColumn(source) {
  if (state.layout === 'one') return false;
  if (state.layout === 'two') return true;
  const doc = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(source);
  const options = doc && doc[1] ? doc[1].split(',').map((s) => s.trim()) : [];
  const cls = doc ? doc[2].trim() : '';
  if (options.includes('onecolumn')) return false;
  if (options.includes('twocolumn')) return true;
  if (cls === 'IEEEtran' && !options.includes('draftcls') && !options.includes('peerreview')) return true;
  if (cls === 'acmart' && options.some((o) => /^(sigconf|sigplan|sigchi)$/.test(o))) return true;
  const head = doc ? source.slice(0, Math.max(0, source.search(/\\begin\{document\}/)) || source.length) : '';
  for (const m of head.matchAll(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    if (m[1].split(',').some((name) => TWO_COLUMN_STYLES.test(name.trim()))) return true;
  }
  return false;
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'HEADER', 'BLOCKQUOTE', 'TABLE', 'PRE', 'HR']);
const SPLITTABLE = new Set(['P', 'UL', 'OL', 'LI', 'BLOCKQUOTE']);
const isBlock = (n) => n.nodeType === 1 && (BLOCK_TAGS.has(n.tagName) ||
  (n.tagName === 'MJX-CONTAINER' && n.getAttribute('display') === 'true'));
const splittableDiv = (n) => n.tagName === 'DIV' && /\b(abstract|thm|quote|quotation|center|flushright)\b/.test(n.className);

// Moves the stage's flowing content into pages; returns the number of pages.
function paginate(root) {
  const flow = [...root.childNodes].filter((n) => n.nodeType === 1 && !n.classList.contains('macros'));
  const pages = document.createElement('div');
  pages.className = 'pages';
  root.append(pages);
  let page, top, cols, col, colIndex;

  const contentHeight = PAGE.height - PAGE.top - PAGE.bottom;
  const newPage = () => {
    page = document.createElement('section');
    page.className = 'page';
    top = document.createElement('div');
    top.className = 'page-top';
    cols = document.createElement('div');
    cols.className = 'cols';
    cols.append(document.createElement('div'), document.createElement('div'));
    for (const c of cols.children) c.className = 'col';
    const number = document.createElement('div');
    number.className = 'page-number';
    number.textContent = String(pages.children.length + 1);
    page.append(top, cols, number);
    pages.append(page);
    sizeColumns();
    colIndex = 0;
    col = cols.children[0];
  };
  const sizeColumns = () => {
    const h = `${Math.max(120, contentHeight - top.offsetHeight)}px`;
    for (const c of cols.children) c.style.height = h;
  };
  const nextColumn = () => {
    if (colIndex === 0) { colIndex = 1; col = cols.children[1]; } else newPage();
  };
  const fits = () => col.scrollHeight <= col.clientHeight + 1;
  const used = () => {
    const last = col.lastElementChild;
    return last ? last.offsetTop + last.offsetHeight - col.offsetTop : 0;
  };

  // Puts as much of `node` as fits at the end of `parent` (inside the current column); returns the rest or null.
  const fitInto = (parent, node) => {
    parent.append(node);
    if (fits()) return null;
    node.remove();
    if (node.nodeType !== 1 || !(SPLITTABLE.has(node.tagName) || splittableDiv(node))) return node;
    const shell = node.cloneNode(false);
    parent.append(shell);
    if (!fits()) { shell.remove(); return node; }
    const kids = [...node.childNodes];
    const rest = node.cloneNode(false);
    rest.removeAttribute('id');
    rest.classList.add('cont');                // continues on the next column: no indent, no list marker
    if (!kids.some(isBlock)) {
      // Inline content: words and inline formulas; find the most that fit by bisection.
      const tokens = [];
      for (const k of kids) {
        if (k.nodeType === 3) for (const w of k.textContent.match(/\S+\s*|\s+/g) || []) tokens.push(document.createTextNode(w));
        else tokens.push(k);
      }
      let lo = 0;
      let hi = tokens.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        shell.replaceChildren(...tokens.slice(0, mid));
        if (fits()) lo = mid; else hi = mid - 1;
      }
      if (lo === 0) { shell.remove(); node.replaceChildren(...tokens); return node; }
      shell.replaceChildren(...tokens.slice(0, lo));
      rest.append(...tokens.slice(lo));
      return rest;
    }
    for (let i = 0; i < kids.length; i++) {
      const left = fitInto(shell, kids[i]);
      if (!left) continue;
      if (!shell.childNodes.length) { shell.remove(); node.replaceChildren(...kids); return node; }
      if (node.tagName === 'OL') {             // keep the numbering going
        const start = Number(node.getAttribute('start')) || 1;
        rest.setAttribute('start', String(start + shell.querySelectorAll(':scope > li:not(.cont)').length));
      }
      rest.append(left, ...kids.slice(i + 1));
      return rest;
    }
    return null;
  };

  newPage();
  for (let i = 0; i < flow.length; i++) {
    const node = flow[i];
    if (node.classList.contains('doc-title')) {       // the title block spans both columns at the top of a page
      if (col.childNodes.length || colIndex) newPage();
      top.append(node);
      sizeColumns();
      continue;
    }
    let rest = node;
    while (rest) {
      const empty = !col.childNodes.length;
      rest = fitInto(col, rest);
      if (!rest) break;
      if (empty && !col.childNodes.length) { col.append(rest); rest = null; break; }   // taller than a column
      nextColumn();
    }
    // A heading is not left alone at the bottom of a column.
    if (/^H[2-4]$/.test(node.tagName) && col.lastElementChild === node && col.clientHeight - used() < 48 && col.childNodes.length > 1) {
      node.remove();
      nextColumn();
      col.append(node);
    }
  }
  return pages.children.length;
}

// Scales the pages to the preview's width; A+ / A− zoom in and out from there.
function fitPages() {
  const pages = preview.querySelector('.pages');
  if (!pages) return;
  const fit = (preview.clientWidth - 40) / PAGE.width;
  const zoom = Math.max(0.3, Math.min(3, fit * (state.fontSize / 20)));
  pages.style.zoom = zoom.toFixed(3);
}
window.addEventListener('resize', fitPages);

function setStatus(text, isError) {
  statusLine.textContent = text;
  statusLine.classList.toggle('error', !!isError);
}

// ---------- one equation: copy and save ----------

function mathItem(container) {
  for (const item of MathJax.startup.document.getMathItemsWithin(preview)) {
    if (item.typesetRoot === container) return item;
  }
  return null;
}

// A standalone SVG of the formula at its on-screen size, in the export colour.
function svgOf(container) {
  const svg = container.querySelector(':scope > svg');
  const box = svg.getBoundingClientRect();
  const copy = svg.cloneNode(true);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', `${box.width.toFixed(2)}px`);
  copy.setAttribute('height', `${box.height.toFixed(2)}px`);
  copy.removeAttribute('style');
  copy.removeAttribute('focusable');
  const text = new XMLSerializer().serializeToString(copy).replace(/currentColor/g, EXPORT_COLOR);
  return { text, width: box.width, height: box.height };
}

function pngOf(container) {
  const { text, width, height } = svgOf(container);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(width * PNG_SCALE);
      canvas.height = Math.ceil(height * PNG_SCALE);
      const context = canvas.getContext('2d');
      context.scale(PNG_SCALE, PNG_SCALE);
      context.drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL('image/png').split(',')[1]);
    };
    image.onerror = () => reject(new Error('the SVG could not be drawn'));
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  });
}

async function equationAction(action) {
  const container = selected;
  hideMenu();
  if (!container) return;
  const item = mathItem(container);
  try {
    switch (action) {
      case 'source':
        jumpTo(item ? locateTex(item.math) : null);
        break;
      case 'tex':
        post({ cmd: 'copyText', text: item ? item.math.trim() : '', what: 'LaTeX' });
        break;
      case 'mathml':
        post({ cmd: 'copyText', text: item ? MathJax.startup.toMML(item.root) : '', what: 'MathML' });
        break;
      case 'svg':
        post({ cmd: 'copyText', text: svgOf(container).text, what: 'SVG' });
        break;
      case 'png':
        post({ cmd: 'copyPng', data: await pngOf(container) });
        break;
      case 'saveSvg':
        post({ cmd: 'saveSvg', data: svgOf(container).text, name: 'equation' });
        break;
      case 'savePng':
        post({ cmd: 'savePng', data: await pngOf(container), name: 'equation' });
        break;
    }
  } catch (error) {
    toast('Failed: ' + error.message);
  }
}

function showMenu(container, x, y) {
  if (selected) selected.classList.remove('selected');
  selected = container;
  container.classList.add('selected');
  menu.hidden = false;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  menu.style.left = `${Math.min(x, window.innerWidth - width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - height - 8)}px`;
}

function hideMenu() {
  menu.hidden = true;
  if (selected) selected.classList.remove('selected');
  selected = null;
}

// ---------- document export ----------

function exportHtml() {
  const styles = (document.getElementById('MJX-SVG-styles') || {}).textContent || '';
  const body = [...preview.children]
    .filter((node) => !node.classList.contains('macros'))
    .map((node) => node.outerHTML)
    .join('\n');
  const title = escapeHtml(currentName.replace(/\.[^.]+$/, ''));
  post({
    cmd: 'exportHtml',
    html: `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body { max-width: 50em; margin: 2em auto; padding: 0 1em; color: #111; background: #fff;
  font: ${state.fontSize}px/1.6 Cambria, Georgia, serif; }
h2, h3, h4 { font-family: "Segoe UI", system-ui, sans-serif; }
${styles}
</style></head>
<body>
${body}
</body></html>`,
  });
}

// ---------- settings ----------

function applySettings() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.style.setProperty('--math-size', `${state.fontSize}px`);
  document.documentElement.style.setProperty('--left', `${(state.split * 100).toFixed(1)}%`);
  $('#font-size').textContent = state.fontSize;
  $('#theme').textContent = state.theme === 'dark' ? 'Light' : 'Dark';
}

function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => post({ cmd: 'settings', ...state }), 300);
}

$('#layout').addEventListener('change', () => {
  state.layout = $('#layout').value;
  saveSettings();
  scheduleRender(0);
});

function setFontSize(size) {
  state.fontSize = Math.max(10, Math.min(48, size));
  applySettings();
  saveSettings();
  scheduleRender(0);
}

function setName(name, dirty) {
  currentName = name || 'Untitled';
  docName.textContent = currentName + (dirty ? ' •' : '');
}

// ---------- editing ----------

function insertAtCursor(snippet) {
  editor.focus();
  const start = editor.selectionStart;
  editor.setRangeText(snippet, start, editor.selectionEnd, 'end');
  const blank = snippet.indexOf('\n\n');          // put the cursor on the empty line of a block
  if (blank >= 0) editor.selectionStart = editor.selectionEnd = start + blank + 1;
  editor.dispatchEvent(new Event('input'));
}

// ---------- syntax colouring ----------

const highlightBox = $('#highlight');
const highlightCode = $('#highlight-code');
const SECTION_COMMANDS = /^\\(part|chapter|section|subsection|subsubsection|paragraph|title|author|maketitle|documentclass|usepackage)\*?$/;
// comment | math | \begin / \end{env} | command | braces and brackets | & and \\ line breaks
const SYNTAX_RE = /(%.*$)|(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\\n])+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))|(\\(?:begin|end))(\s*\{)([^}\n]*)(\})|(\\\\|\\[A-Za-z@]+\*?|\\.)|([{}[\]])|(&|~)/gm;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function colourCommands(text) {
  return text.replace(/(\\[A-Za-z@]+|\\.)|([^\\]+)/g, (all, cmd, rest) => cmd ? `<span class="k">${esc(cmd)}</span>` : esc(rest));
}

function colourLatex(text) {
  let out = '';
  let last = 0;
  SYNTAX_RE.lastIndex = 0;
  for (let m; (m = SYNTAX_RE.exec(text));) {
    if (m[0] === '') { SYNTAX_RE.lastIndex++; continue; }
    out += esc(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) out += `<span class="c">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="m">${colourCommands(m[2])}</span>`;
    else if (m[3]) out += `<span class="s">${m[3]}</span><span class="b">${esc(m[4])}</span><span class="e">${esc(m[5])}</span><span class="b">}</span>`;
    else if (m[7]) out += `<span class="${SECTION_COMMANDS.test(m[7]) ? 's' : m[7] === '\\\\' ? 'x' : 'k'}">${esc(m[7])}</span>`;
    else if (m[8]) out += `<span class="b">${esc(m[8])}</span>`;
    else out += `<span class="x">${esc(m[0])}</span>`;
  }
  return out + esc(text.slice(last));
}

// ---------- from the preview back to the source ----------
// Double-click in the preview (or "Show in source" on an equation): the editor selects the LaTeX it came from
// and scrolls to it, opening the project file it is in when that is not the one being edited. The converter
// keeps no positions, so the place is found by matching the clicked words (a formula by its TeX) in the
// sources, skipping the markup between them.

let mainRel = '';             // the main file's path inside the project
let pendingJump = null;       // { path, start, end } to show once that file has opened

function sourceFiles() {
  const list = [{ path: null, text: editor.value }];
  const mainDir = mainRel.includes('/') ? mainRel.slice(0, mainRel.lastIndexOf('/') + 1) : '';
  if (mainText !== null && mainRel) list.push({ path: mainRel, text: mainText });
  for (const [rel, text] of Object.entries(inputFiles)) list.push({ path: mainDir + rel, text });
  return list;
}

const WORD_RE = /[\p{L}\p{N}]+/gu;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Between two words of the text: spaces, punctuation, braces, ~, $ and commands such as \textbf or \cite{...}.
const GAP = String.raw`(?:[^\p{L}\p{N}]|\\[A-Za-z@]+\*?)+`;

// Finds the clicked words in the sources: the longest run around the clicked word that matches somewhere.
function locateWords(words, index) {
  const files = sourceFiles();
  for (let k = Math.min(4, words.length); k >= 0; k--) {
    const from = Math.max(0, index - k);
    const to = Math.min(words.length, index + k + 1);
    if (k > 0 && to - from < 2) continue;
    const re = new RegExp(words.slice(from, to).map(escRe).join(GAP), 'u');
    for (const f of files) {
      const text = f.text;
      const m = re.exec(text);
      if (!m || inComment(text, m.index)) continue;
      // Narrow the selection to the clicked word inside the match.
      const inner = new RegExp(escRe(words[index]), 'u');
      let skip = 0;
      for (let i = from; i < index; i++) {
        const w = new RegExp(escRe(words[i]), 'u').exec(text.slice(m.index + skip));
        if (w) skip += w.index + words[i].length;
      }
      const hit = inner.exec(text.slice(m.index + skip));
      const start = hit ? m.index + skip + hit.index : m.index;
      return { path: f.path, start, end: hit ? start + words[index].length : m.index + m[0].length };
    }
  }
  return null;
}

function inComment(text, at) {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  return /(^|[^\\])%/.test(text.slice(lineStart, at));
}

// A piece of TeX (a formula, a TikZ picture): exact first, then with any spacing.
function locateTex(tex) {
  const needle = tex.trim();
  if (!needle) return null;
  const loose = new RegExp(needle.split(/\s+/).map(escRe).join(String.raw`\s*`));
  for (const pass of [0, 1]) {
    for (const f of sourceFiles()) {
      let start = -1;
      let length = needle.length;
      if (pass === 0) start = f.text.indexOf(needle);
      else {
        const m = loose.exec(f.text);
        if (m) { start = m.index; length = m[0].length; }
      }
      if (start >= 0 && !inComment(f.text, start)) return { path: f.path, start, end: start + length };
    }
  }
  return null;
}

function jumpTo(place) {
  if (!place) { toast('Could not find that in the source'); return; }
  if (place.path === null) { revealRange(place.start, place.end); return; }
  pendingJump = place;
  post({ cmd: 'openEntry', path: place.path });
}

// Selects [start, end) in the editor and scrolls it to a third of the way down, with a brief flash.
function revealRange(start, end) {
  editor.focus();
  editor.setSelectionRange(start, end);
  paintHighlight();
  // The coloured copy behind the editor has the same layout: measure the place there.
  let rect = null;
  let left = start;
  const walker = document.createTreeWalker(highlightCode, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (left <= node.length) {
      const range = document.createRange();
      range.setStart(node, left);
      range.setEnd(node, Math.min(node.length, left + Math.max(1, end - start)));
      rect = range.getClientRects()[0] || range.getBoundingClientRect();
      break;
    }
    left -= node.length;
  }
  if (!rect) return;
  const box = highlightBox.getBoundingClientRect();
  const y = rect.top - box.top + highlightBox.scrollTop;
  editor.scrollTop = Math.max(0, y - editor.clientHeight / 3);
  highlightBox.scrollTop = editor.scrollTop;
  const flash = document.createElement('div');
  flash.className = 'jump-flash';
  flash.style.top = `${y - editor.scrollTop - 2}px`;
  flash.style.left = `${rect.left - box.left - 3}px`;
  flash.style.width = `${Math.max(rect.width, 8) + 6}px`;
  flash.style.height = `${rect.height + 4}px`;
  $('#editor-wrap').append(flash);
  setTimeout(() => flash.remove(), 1600);
}

// The words of the block that was double-clicked, and which of them is under the pointer.
function clickedWords(x, y) {
  const caret = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
  if (!caret || !preview.contains(caret.startContainer)) return null;
  const block = (caret.startContainer.nodeType === 1 ? caret.startContainer : caret.startContainer.parentElement)
    .closest('p, li, h1, h2, h3, h4, .authors, .date, .float, .thm, .abstract, td, div');
  if (!block) return null;
  const before = document.createRange();
  before.setStart(block, 0);
  before.setEnd(caret.startContainer, caret.startOffset);
  const offset = before.toString().length;
  const text = block.textContent;
  const words = [];
  let index = -1;
  for (const m of text.matchAll(WORD_RE)) {
    if (index < 0 && m.index + m[0].length >= offset) index = words.length;
    words.push(m[0]);
  }
  if (!words.length) return null;
  return { words, index: index < 0 ? words.length - 1 : index };
}

preview.addEventListener('dblclick', (event) => {
  hideMenu();
  const math = event.target.closest('mjx-container');
  if (math && !math.closest('.macros')) {
    const item = mathItem(math);
    jumpTo(item ? locateTex(item.math) : null);
    return;
  }
  const picture = event.target.closest('.tikz-link');
  if (picture) {
    closeTikz();                             // the first click of the double-click opened the viewer
    const pictures = extractTikz(fullSource());
    const p = pictures[+picture.dataset.tikz];
    jumpTo(p ? locateTex(p.code) : null);
    return;
  }
  const clicked = clickedWords(event.clientX, event.clientY);
  if (clicked) jumpTo(locateWords(clicked.words, clicked.index));
});

let highlightFrame = 0;
let highlighted = null;
function paintHighlight() {
  if (highlighted !== editor.value) {
    highlighted = editor.value;
    // Past ~400 kB colouring would slow typing; the text then shows uncoloured.
    highlightCode.innerHTML = highlighted.length > 400000 ? esc(highlighted) : colourLatex(highlighted);
    highlightCode.append('\n');              // a trailing newline needs a line to show on
  }
  highlightBox.scrollTop = editor.scrollTop;
  highlightBox.scrollLeft = editor.scrollLeft;
}

function highlight() {
  cancelAnimationFrame(highlightFrame);
  highlightFrame = requestAnimationFrame(paintHighlight);
}
editor.addEventListener('scroll', () => {
  highlightBox.scrollTop = editor.scrollTop;
  highlightBox.scrollLeft = editor.scrollLeft;
});

function onEdit() {
  highlight();
  post({ cmd: 'change', text: editor.value });
  setName(currentName, true);
  // Long documents wait a little longer, so typing does not re-render on every key.
  scheduleRender(Math.min(900, 180 + editor.value.length / 100));
}

function command(name) {
  switch (name) {
    case 'save':
    case 'saveAs':
    case 'saveZip':
      post({ cmd: name, text: editor.value });
      break;
    case 'exportHtml':
      exportHtml();
      break;
    case 'exportPdf':
      post({ cmd: name, paged: preview.classList.contains('paged') });   // pages carry their own margins
      break;
    default:
      post({ cmd: name });
  }
}

function toast(text) {
  const box = $('#toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.hidden = true; }, 1800);
}

// ---------- TikZ viewer ----------
// TikZ needs real TeX, which MathJax is not, so pictures are compiled by TikZJax (TeX in WebAssembly, bundled).
// It is loaded the first time the viewer opens and each compiled picture is kept, so it runs once per picture.

const tikzBox = $('#tikzview');
const tikzImage = $('#tikz-image');
const tikzCanvas = $('#tikz-canvas');
const tikzSvgs = new Map();   // compile key -> SVG markup
const tikzFonts = new Map();  // font name -> data: URL, for exports
const tikz = { pictures: [], index: 0, zoom: 1, fit: true, width: 0, height: 0, token: 0 };
let tikzJaxReady = null;
const tikzLog = [];           // TeX output and errors of the current compile, shown when it fails

function logTikz(...parts) {
  tikzLog.push(parts.map((p) => (p && p.stack) || String(p)).join(' '));
  if (tikzLog.length > 400) tikzLog.splice(0, tikzLog.length - 400);
}

// TikZJax runs in a hidden frame: TeX holds a few hundred MB of WebAssembly memory, and removing the frame
// (20 s after the viewer closes) gives all of it back. Compiled pictures stay in tikzSvgs.
let tikzFrame = null;
let tikzUnloadTimer = 0;

function loadTikzJax() {
  clearTimeout(tikzUnloadTimer);
  if (!document.querySelector('link[href="tikzjax/fonts.css"]')) {   // the TeX fonts, to show the SVG text here
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'tikzjax/fonts.css';
    document.head.append(css);
  }
  if (!tikzJaxReady) {
    tikzJaxReady = new Promise((resolve, reject) => {
      const base = location.origin + '/tikzjax/';
      tikzFrame = document.createElement('iframe');
      tikzFrame.hidden = true;
      tikzFrame.setAttribute('aria-hidden', 'true');
      tikzFrame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8">
        <script src="${base}tikzjax.js"><\/script></head><body></body></html>`;
      tikzFrame.onload = () => {
        const win = tikzFrame.contentWindow;
        if (!win.TikzJax) { unloadTikzJax(); reject(new Error('TikZJax could not be loaded')); return; }
        // TikZJax prints the TeX log with console.log; keep it so a failed picture can show why.
        const log = win.console.log.bind(win.console);
        win.console.log = (...parts) => { logTikz(...parts); log(...parts); };
        win.addEventListener('error', (event) => logTikz('error:', event.message));
        win.addEventListener('unhandledrejection', (event) => logTikz('rejection:', event.reason));
        resolve(tikzFrame.contentDocument);
      };
      document.body.append(tikzFrame);
    });
  }
  return tikzJaxReady;
}

function unloadTikzJax() {
  clearTimeout(tikzUnloadTimer);
  if (tikzFrame) tikzFrame.remove();
  tikzFrame = null;
  tikzJaxReady = null;
}

function closeTikz() {
  if (tikzBox.hidden) return;
  tikzBox.hidden = true;
  tikz.token++;                                // a compile still running is not shown
  clearTimeout(tikzUnloadTimer);
  tikzUnloadTimer = setTimeout(unloadTikzJax, 20000);
}

const tikzKey = (p) => JSON.stringify([p.code, p.packages, p.libraries, p.preamble]);

// Compiles one picture; resolves with its SVG markup.
async function compileTikz(picture) {
  const key = tikzKey(picture);
  if (tikzSvgs.has(key)) return tikzSvgs.get(key);
  const frame = await loadTikzJax();
  const holder = frame.createElement('div');
  const script = frame.createElement('script');
  script.type = 'text/tikz';
  script.dataset.showConsole = 'true';
  script.dataset.disableCache = 'true';     // compiled pictures are kept here instead
  tikzLog.length = 0;
  if (Object.keys(picture.packages).length) script.dataset.texPackages = JSON.stringify(picture.packages);
  if (picture.libraries.length) script.dataset.tikzLibraries = picture.libraries.join(',');
  if (picture.preamble) script.dataset.addToPreamble = picture.preamble;
  script.textContent = picture.code;
  const svg = await new Promise((resolve, reject) => {
    const done = (fn, value) => { clearTimeout(timer); watch.disconnect(); holder.remove(); fn(value); };
    // TikZJax replaces the script with the SVG and fires tikzjax-load-finished on it; when TeX fails it puts
    // an <img> there instead.
    holder.addEventListener('tikzjax-load-finished', (event) => done(resolve, event.target.outerHTML));
    const watch = new MutationObserver(() => {
      if (holder.querySelector('img')) done(reject, new Error('TeX could not compile this picture.'));
    });
    watch.observe(holder, { childList: true, subtree: true });
    const timer = setTimeout(() => done(reject, new Error('Compiling took longer than 30 s.')), 30000);
    // Script first, then one insertion: TikZJax's observer would otherwise see it twice and compile it twice.
    holder.append(script);
    frame.body.append(holder);
  });
  if (tikzSvgs.size > 50) tikzSvgs.delete(tikzSvgs.keys().next().value);
  tikzSvgs.set(key, svg);
  return svg;
}

function tikzMessage(text, isError) {
  tikzImage.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'msg' + (isError ? ' error' : '');
  div.textContent = text;
  tikzImage.append(div);
}

function openTikz(index = 0) {
  tikz.pictures = extractTikz(fullSource());
  tikzBox.hidden = false;
  tikzBox.focus();
  hideMenu();
  showTikz(Math.max(0, Math.min(index, tikz.pictures.length - 1)));
}

async function showTikz(index) {
  const count = tikz.pictures.length;
  const token = ++tikz.token;
  $('#tikz-pos').textContent = count ? `${index + 1} / ${count}` : '0 / 0';
  $('#tikz-prev').disabled = index <= 0;
  $('#tikz-next').disabled = index >= count - 1;
  for (const b of tikzBox.querySelectorAll('[data-tikz], #tikz-zoom-in, #tikz-zoom-out, #tikz-fit')) b.disabled = true;
  if (!count) {
    tikz.index = 0;
    $('#tikz-source').textContent = '';
    $('#tikz-status').textContent = '';
    tikzMessage('This document has no tikzpicture or tikzcd environment.\n' +
      'Add one, e.g. from Insert… → TikZ picture, and open the viewer again.');
    return;
  }
  tikz.index = index;
  const picture = tikz.pictures[index];
  $('#tikz-source').textContent = picture.code;
  const cached = tikzSvgs.has(tikzKey(picture));
  if (!cached) tikzMessage(tikzJaxReady ? 'Compiling…' : 'Starting TeX and compiling… (takes a few seconds the first time)');
  $('#tikz-status').textContent = '';
  const started = performance.now();
  let svg;
  try {
    svg = await compileTikz(picture);
  } catch (error) {
    if (token !== tikz.token) return;
    // The first TeX error and the source line it stopped at ("l.5 ...").
    const first = tikzLog.findIndex((line) => line.startsWith('!'));
    const where = first < 0 ? -1 : tikzLog.findIndex((line, i) => i > first && /^l\.\d+/.test(line));
    const detail = first < 0 ? '' : [tikzLog[first], where > 0 ? tikzLog[where] : ''].join('\n').trim() + '\n\n';
    tikzMessage(error.message + '\n\n' + detail +
      'Packages TikZJax can load: ' + [...TIKZJAX_PACKAGES].join(', ') + '.', true);
    $('#tikz-source').textContent = picture.code + '\n\n% ---- TeX log ----\n' + tikzLog.slice(-60).join('\n');
    return;
  }
  if (token !== tikz.token) return;            // the user moved on meanwhile
  tikzImage.innerHTML = svg;
  const element = tikzImage.querySelector('svg');
  let width = parseFloat(element.getAttribute('width'));
  let height = parseFloat(element.getAttribute('height'));
  if (!element.getAttribute('viewBox') && width && height) element.setAttribute('viewBox', `0 0 ${width} ${height}`);
  // TikZ's bounding box cuts through the outermost line widths; a 2 pt margin keeps them whole.
  const view = (element.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  if (view.length === 4 && view.every(Number.isFinite) && width && height) {
    const m = 2;
    element.setAttribute('viewBox', `${view[0] - m} ${view[1] - m} ${view[2] + 2 * m} ${view[3] + 2 * m}`);
    width += 2 * m * (width / view[2]);
    height += 2 * m * (height / view[3]);
  }
  element.style.overflow = 'visible';
  tikz.width = width || element.getBoundingClientRect().width;
  tikz.height = height || element.getBoundingClientRect().height;
  element.removeAttribute('width');
  element.removeAttribute('height');
  tikz.fit = true;
  applyTikzZoom();
  for (const b of tikzBox.querySelectorAll('[data-tikz], #tikz-zoom-in, #tikz-zoom-out, #tikz-fit')) b.disabled = false;
  $('#tikz-status').textContent = cached
    ? `${Math.round(tikz.width)} × ${Math.round(tikz.height)} pt`
    : `${Math.round(tikz.width)} × ${Math.round(tikz.height)} pt · compiled in ${((performance.now() - started) / 1000).toFixed(1)} s`;
}

// Points to CSS pixels; "fit" fills the canvas, up to 4×.
const PT = 96 / 72;
function applyTikzZoom() {
  const element = tikzImage.querySelector('svg');
  if (!element || !tikz.width) return;
  if (tikz.fit) {
    const box = tikzCanvas.getBoundingClientRect();
    tikz.zoom = Math.min(4, (box.width - 48) / (tikz.width * PT), (box.height - 48) / (tikz.height * PT));
  }
  element.style.width = `${tikz.width * PT * tikz.zoom}px`;
  element.style.height = `${tikz.height * PT * tikz.zoom}px`;
  $('#tikz-zoom').textContent = `${Math.round(tikz.zoom * 100)}%`;
}

function zoomTikz(factor) {
  tikz.fit = false;
  tikz.zoom = Math.max(0.1, Math.min(16, tikz.zoom * factor));
  applyTikzZoom();
}

// A standalone SVG of the picture at its natural size, with the TeX fonts it uses embedded, so it looks the
// same in other programs and when drawn to a PNG.
async function tikzSvgText() {
  const element = tikzImage.querySelector('svg');
  const copy = element.cloneNode(true);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', `${tikz.width}pt`);
  copy.setAttribute('height', `${tikz.height}pt`);
  copy.removeAttribute('style');
  const names = new Set([...copy.querySelectorAll('[font-family]')].map((e) => e.getAttribute('font-family')));
  const faces = [];
  for (const name of names) {
    if (!/^[\w-]+$/.test(name)) continue;
    if (!tikzFonts.has(name)) {
      try {
        const response = await fetch(`tikzjax/fonts/${name}.woff2`);
        if (!response.ok) continue;
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        tikzFonts.set(name, 'data:font/woff2;base64,' + btoa(binary));
      } catch { continue; }
    }
    faces.push(`@font-face{font-family:${name};src:url(${tikzFonts.get(name)}) format('woff2')}`);
  }
  if (faces.length) {
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = faces.join('\n');
    copy.insertBefore(style, copy.firstChild);
  }
  return new XMLSerializer().serializeToString(copy).replace(/currentColor/g, EXPORT_COLOR);
}

// PNG on white at PNG_SCALE pixels per CSS pixel.
async function tikzPng() {
  const text = await tikzSvgText();
  const width = tikz.width * PT;
  const height = tikz.height * PT;
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * PNG_SCALE);
  canvas.height = Math.ceil(height * PNG_SCALE);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}

async function tikzAction(action) {
  if (!tikzImage.querySelector('svg')) return;
  const name = `tikz-${tikz.index + 1}`;
  try {
    switch (action) {
      case 'tex': post({ cmd: 'copyText', text: tikz.pictures[tikz.index].code, what: 'LaTeX' }); break;
      case 'svg': post({ cmd: 'copyText', text: await tikzSvgText(), what: 'SVG' }); break;
      case 'png': post({ cmd: 'copyPng', data: await tikzPng() }); break;
      case 'saveSvg': post({ cmd: 'saveSvg', data: await tikzSvgText(), name }); break;
      case 'savePng': post({ cmd: 'savePng', data: await tikzPng(), name }); break;
    }
  } catch (error) {
    toast('Failed: ' + error.message);
  }
}

function updateTikzCount(source = fullSource()) {
  TIKZ_BEGIN_RE.lastIndex = 0;
  const n = (source.match(TIKZ_BEGIN_RE) || []).length;
  $('#tikz-count').textContent = n ? String(n) : '';
}

$('#tikz-toggle').addEventListener('click', () => openTikz(0));
$('#tikz-close').addEventListener('click', closeTikz);
$('#tikz-prev').addEventListener('click', () => showTikz(tikz.index - 1));
$('#tikz-next').addEventListener('click', () => showTikz(tikz.index + 1));
$('#tikz-zoom-in').addEventListener('click', () => zoomTikz(1.25));
$('#tikz-zoom-out').addEventListener('click', () => zoomTikz(0.8));
$('#tikz-fit').addEventListener('click', () => { tikz.fit = true; applyTikzZoom(); });
for (const button of tikzBox.querySelectorAll('[data-tikz]')) {
  button.addEventListener('click', () => tikzAction(button.dataset.tikz));
}
tikzCanvas.addEventListener('wheel', (event) => {
  if (!event.ctrlKey) return;
  event.preventDefault();
  zoomTikz(event.deltaY < 0 ? 1.1 : 1 / 1.1);
}, { passive: false });
window.addEventListener('resize', () => { if (!tikzBox.hidden && tikz.fit) applyTikzZoom(); });
tikzBox.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.target.closest('summary')) return;
  const keys = {
    ArrowLeft: () => { if (tikz.index > 0) showTikz(tikz.index - 1); },
    ArrowRight: () => { if (tikz.index < tikz.pictures.length - 1) showTikz(tikz.index + 1); },
    '+': () => zoomTikz(1.25), '=': () => zoomTikz(1.25), '-': () => zoomTikz(0.8),
    '0': () => { tikz.fit = true; applyTikzZoom(); },
  };
  if (keys[event.key]) { event.preventDefault(); keys[event.key](); }
});

// ---------- templates dialog ----------

const templatesBox = $('#templates');

function importStatus(text, isError) {
  const line = $('#import-status');
  line.textContent = text;
  line.classList.toggle('error', !!isError);
}

function showTemplates() {
  const now = Date.now();
  $('#today').textContent = 'today ' + new Date(now).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const list = $('#template-list');
  list.replaceChildren();
  const open = openTemplates(now);
  for (const t of open) {
    const days = Math.ceil((deadlineEnd(t.due) - now) / 86400000);
    const button = document.createElement('button');
    button.className = 'template';
    button.innerHTML = `<span class="name"></span><span class="when"></span><span class="about"></span>`;
    button.querySelector('.name').textContent = t.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = t.rolling ? 'rolling' : t.estimated ? 'estimated' : 'official';
    button.querySelector('.name').append(tag);
    const when = button.querySelector('.when');
    when.textContent = `${t.rolling ? 'next ' : ''}${t.due} · ${days} day${days === 1 ? '' : 's'} left`;
    when.classList.toggle('soon', days <= 14);
    button.querySelector('.about').textContent = t.about;
    button.addEventListener('click', () => {
      // Checked again at the click: the dialog may have stayed open past the deadline.
      if (deadlineEnd(t.rolling ? nextRolling(Date.now()) : t.deadline) <= Date.now()) {
        importStatus(`The ${t.name} submission deadline has passed.`, true);
        showTemplates();
        return;
      }
      startImport(t.url, t.main, t.name);
    });
    list.append(button);
  }
  $('#template-none').hidden = open.length > 0;
  $('#pick').hidden = true;
  importStatus('');
  templatesBox.hidden = false;
}

function startImport(url, main, label) {
  $('#pick').hidden = true;
  importStatus(`Downloading ${label || url}…`);
  post({ cmd: 'importUrl', url, main: main || '', name: label || '' });
}

// ---------- the project's files ----------
// A tree of the project's folders and files beside the editor. Text files open in the editor; the preview
// keeps showing the main document. Figures and PDFs open in their own app.

const filesPanel = $('#files');
const treeBox = $('#file-tree');
let treeFolder = '';                       // where New file / New folder go: the last folder clicked
const collapsed = new Set();               // folders closed by the user

function applyContext(message) {
  inputFiles = message.files || {};
  projectName = message.project || '';
  mainText = typeof message.mainText === 'string' ? message.mainText : null;
  editingRel = message.editing || '';
  mainRel = message.main || '';
  mainName = message.mainName || '';
  if (message.tree) renderTree(message.tree, message.current, message.main);
  showFilesPanel();
}

function showFilesPanel() {
  const show = !!projectName && state.showFiles;
  filesPanel.hidden = !show;
  document.documentElement.style.setProperty('--files', show ? 'var(--files-width)' : '0px');
  $('#files-toggle').hidden = !projectName;
  $('#files-toggle').classList.toggle('on', show);
  $('#preview-of').textContent = mainText !== null && mainName ? `Preview: ${mainName}` : '';
}

const TEXT_FILE = /\.(tex|bib|sty|cls|bst|bbx|cbx|cfg|def|clo|txt|md|bbl|ltx|dtx|ins|csv|json|ya?ml|py)$|^[^.]+$/i;

function renderTree(entries, current, main) {
  $('#files-title').textContent = projectName || 'Files';
  // path -> { dirs: Map, files: [] }
  const root = { dirs: new Map(), files: [] };
  const folderOf = (path) => {
    let node = root;
    if (!path) return node;
    for (const part of path.split('/')) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part);
    }
    return node;
  };
  for (const e of entries || []) {
    if (e.dir) folderOf(e.path);
    else {
      const slash = e.path.lastIndexOf('/');
      folderOf(slash < 0 ? '' : e.path.slice(0, slash)).files.push(e.path);
    }
  }
  const make = (node, prefix, depth) => {
    const list = document.createElement('ul');
    for (const name of [...node.dirs.keys()].sort((a, b) => a.localeCompare(b))) {
      const path = prefix + name;
      const li = document.createElement('li');
      const row = entryRow(path, name, 'folder', depth);
      row.classList.toggle('open', !collapsed.has(path));
      row.classList.toggle('target', treeFolder === path);
      li.append(row);
      if (!collapsed.has(path)) li.append(make(node.dirs.get(name), path + '/', depth + 1));
      list.append(li);
    }
    for (const path of node.files.sort((a, b) => a.localeCompare(b))) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      const li = document.createElement('li');
      const row = entryRow(path, name, TEXT_FILE.test(name) ? 'text' : 'other', depth);
      row.classList.toggle('current', path === current);
      if (path === main) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'main';
        row.querySelector('.label').append(tag);
      }
      li.append(row);
      list.append(li);
    }
    return list;
  };
  treeBox.replaceChildren(make(root, '', 0));
  renderTree.last = [entries, current, main];
}

function entryRow(path, name, kind, depth) {
  const row = document.createElement('div');
  row.className = `entry ${kind}`;
  const ext = kind === 'folder' ? '' : (/\.([A-Za-z0-9]+)$/.exec(name) || ['', ''])[1].toLowerCase();
  row.dataset.type = kind === 'folder' ? 'folder'
    : ext === 'tex' ? 'tex' : ext === 'bib' || ext === 'bbl' ? 'bib'
    : ['sty', 'cls', 'bst', 'bbx', 'cbx', 'cfg', 'def', 'clo'].includes(ext) ? 'style'
    : ['png', 'jpg', 'jpeg', 'gif', 'svg', 'eps', 'pdf', 'tif', 'tiff', 'bmp', 'webp'].includes(ext) ? 'image'
    : 'doc';
  row.style.paddingLeft = `${8 + depth * 14}px`;
  row.title = path;
  const label = document.createElement('button');
  label.className = 'label';
  label.textContent = name;
  label.addEventListener('click', () => {
    if (kind === 'folder') {
      if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
      treeFolder = path;
      renderTree(...renderTree.last);
    } else {
      const slash = path.lastIndexOf('/');
      treeFolder = slash < 0 ? '' : path.slice(0, slash);
      post({ cmd: 'openEntry', path });
    }
  });
  const actions = document.createElement('span');
  actions.className = 'actions';
  const action = (text, title, fn) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', (event) => { event.stopPropagation(); fn(); });
    actions.append(b);
  };
  if (kind !== 'folder' && /\.tex$/i.test(name)) action('★', 'Make this the main file', () => post({ cmd: 'setMain', path }));
  action('✎', 'Rename or move (type a new path)', () => {
    const to = prompt('New name or path inside the project (e.g. sections/intro.tex)', path);
    if (to && to.trim() && to.trim() !== path) post({ cmd: 'renameEntry', path, to: to.trim() });
  });
  action('×', 'Move to the Recycle Bin', () => post({ cmd: 'deleteEntry', path }));
  row.append(label, actions);
  return row;
}

function newEntry(folder) {
  const where = treeFolder ? treeFolder + '/' : '';
  const name = prompt(folder ? `New folder in ${where || 'the project'}` : `New file in ${where || 'the project'} (e.g. intro.tex, refs.bib)`,
    folder ? '' : '.tex');
  if (!name || !name.trim() || name.trim() === '.tex') return;
  post({ cmd: folder ? 'newFolder' : 'newFile', path: where + name.trim().replace(/^\/+/, '') });
}

$('#new-file').addEventListener('click', () => newEntry(false));
$('#new-folder').addEventListener('click', () => newEntry(true));
$('#files-root').addEventListener('click', () => { treeFolder = ''; if (renderTree.last) renderTree(...renderTree.last); });
$('#files-toggle').addEventListener('click', () => {
  state.showFiles = !state.showFiles;
  showFilesPanel();
  saveSettings();
});

// ---------- projects ----------
// Each project is a folder in Documents\LaTeX Projects with its main .tex and the files it uses.

const projectsBox = $('#projects');

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const units = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week']];
  if (s >= 2592000) return new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });
  let [size, unit] = units[0];
  for (const u of units) if (s >= u[0]) [size, unit] = u;
  const n = Math.floor(s / size);
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

function showProjects() {
  projectsBox.hidden = false;
  $('#new-project-name').value = '';
  post({ cmd: 'projects' });
  setTimeout(() => $('#new-project-name').focus(), 0);
}

function renderProjects(list, root) {
  $('#projects-root').textContent = root || '';
  const box = $('#project-list');
  box.replaceChildren();
  $('#project-none').hidden = list.length > 0;
  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'project' + (p.current ? ' current' : '');
    row.innerHTML = '<button class="open"><span class="name"></span><span class="when"></span><span class="about"></span></button>' +
      '<div class="actions"><button data-act="rename" title="Rename">Rename</button>' +
      '<button data-act="reveal" title="Show the folder in File Explorer">Folder</button>' +
      '<button data-act="delete" title="Move to the Recycle Bin">Delete</button></div>';
    row.querySelector('.name').textContent = p.name;
    if (p.current) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'open';
      row.querySelector('.name').append(tag);
    }
    row.querySelector('.when').textContent = ago(p.changed);
    row.querySelector('.about').textContent = p.main || 'no .tex file';
    row.querySelector('.open').addEventListener('click', () => {
      projectsBox.hidden = true;
      post({ cmd: 'openProject', name: p.name });
    });
    row.querySelector('[data-act="rename"]').addEventListener('click', () => {
      const to = prompt('New name for the project', p.name);
      if (to && to.trim() && to.trim() !== p.name) post({ cmd: 'renameProject', name: p.name, to: to.trim() });
    });
    row.querySelector('[data-act="reveal"]').addEventListener('click', () => post({ cmd: 'revealProject', name: p.name }));
    row.querySelector('[data-act="delete"]').addEventListener('click', () => post({ cmd: 'deleteProject', name: p.name }));
    box.append(row);
  }
}

$('#projects-toggle').addEventListener('click', showProjects);
$('#projects-close').addEventListener('click', () => { projectsBox.hidden = true; });
projectsBox.addEventListener('click', (event) => { if (event.target === projectsBox) projectsBox.hidden = true; });
$('#new-project-form').addEventListener('submit', (event) => {
  event.preventDefault();
  projectsBox.hidden = true;
  post({ cmd: 'newProject', name: $('#new-project-name').value.trim() });
});
$('#projects-import').addEventListener('click', () => { projectsBox.hidden = true; showTemplates(); });

$('#templates-toggle').addEventListener('click', showTemplates);
$('#templates-close').addEventListener('click', () => { templatesBox.hidden = true; });
templatesBox.addEventListener('click', (event) => { if (event.target === templatesBox) templatesBox.hidden = true; });
$('#url-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = $('#url').value.trim();
  if (url) startImport(url, '', '');
});

// ---------- wiring ----------

for (const [label, snippet] of SNIPPETS) {
  const option = document.createElement('option');
  option.value = snippet;
  option.textContent = label;
  $('#snippets').append(option);
}
$('#snippets').addEventListener('change', (event) => {
  if (event.target.value) insertAtCursor(event.target.value);
  event.target.value = '';
});

document.querySelectorAll('[data-cmd]').forEach((button) =>
  button.addEventListener('click', () => command(button.dataset.cmd)));
menu.querySelectorAll('[data-eq]').forEach((button) =>
  button.addEventListener('click', () => equationAction(button.dataset.eq)));

editor.addEventListener('input', onEdit);
editor.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
    onEdit();
  }
});

preview.addEventListener('click', (event) => {
  const picture = event.target.closest('.tikz-link');
  if (picture) { openTikz(+picture.dataset.tikz); return; }
  const container = event.target.closest('mjx-container');
  if (!container || container.closest('.macros')) { hideMenu(); return; }
  event.stopPropagation();
  showMenu(container, event.clientX + 4, event.clientY + 4);
});
document.addEventListener('click', (event) => { if (!menu.contains(event.target)) hideMenu(); });
preview.addEventListener('scroll', hideMenu);

$('#macros-toggle').addEventListener('click', () => {
  const panel = $('#macros-panel');
  panel.hidden = !panel.hidden;
  $('#macros-toggle').classList.toggle('on', !panel.hidden);
  if (!panel.hidden) macrosBox.focus();
});
macrosBox.addEventListener('input', () => {
  state.macros = macrosBox.value;
  saveSettings();
  scheduleRender(300);
});

$('#font-down').addEventListener('click', () => setFontSize(state.fontSize - 2));
$('#font-up').addEventListener('click', () => setFontSize(state.fontSize + 2));
$('#theme').addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applySettings();
  saveSettings();
});

const help = $('#help');
$('#help-toggle').addEventListener('click', () => { help.hidden = false; });
$('#help-close').addEventListener('click', () => { help.hidden = true; });
help.addEventListener('click', (event) => { if (event.target === help) help.hidden = true; });

// Divider: drag to resize the editor and preview.
const divider = $('#divider');
divider.addEventListener('pointerdown', (event) => {
  divider.setPointerCapture(event.pointerId);
  divider.classList.add('drag');
});
divider.addEventListener('pointermove', (event) => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const box = $('#split').getBoundingClientRect();
  const filesWidth = filesPanel.hidden ? 0 : filesPanel.getBoundingClientRect().width;
  state.split = Math.max(0.15, Math.min(0.85, (event.clientX - box.left - filesWidth) / box.width));
  applySettings();
});
divider.addEventListener('pointerup', (event) => {
  divider.releasePointerCapture(event.pointerId);
  divider.classList.remove('drag');
  saveSettings();
});

document.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (event.key === 'F1') { event.preventDefault(); help.hidden = false; return; }
  if (event.key === 'Escape') { hideMenu(); help.hidden = true; templatesBox.hidden = true; projectsBox.hidden = true; closeTikz(); return; }
  if (!event.ctrlKey || event.altKey) return;
  const actions = {
    s: () => command(event.shiftKey ? 'saveAs' : 'save'),
    o: () => command('open'),
    n: () => command('new'),
    t: () => showTemplates(),
    p: () => showProjects(),
    g: () => openTikz(0),
    '=': () => setFontSize(state.fontSize + 2),
    '+': () => setFontSize(state.fontSize + 2),
    '-': () => setFontSize(state.fontSize - 2),
    '0': () => setFontSize(20),
  };
  if (actions[key]) { event.preventDefault(); actions[key](); }
  else if (key === 'p' || key === 'r') event.preventDefault();   // no print dialog, no reload
});

// Dropping a file opens it; the host reads its path.
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
  event.preventDefault();
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length && host && host.postMessageWithAdditionalObjects) {
    host.postMessageWithAdditionalObjects({ cmd: 'dropFile' }, files);
  }
});

if (host) {
  host.addEventListener('message', (event) => {
    const message = event.data;
    switch (message.cmd) {
      case 'init':
        state.theme = message.theme === 'dark' ? 'dark' : 'light';
        state.fontSize = message.fontSize || 20;
        state.macros = message.macros || '';
        state.split = message.split > 0.1 && message.split < 0.9 ? message.split : 0.5;
        state.layout = ['one', 'two'].includes(message.layout) ? message.layout : 'auto';
        $('#layout').value = state.layout;
        if (message.sample && !state.macros) {
          state.macros = '\\newcommand{\\R}{\\mathbb{R}}';   // the sample uses \R
          saveSettings();
        }
        macrosBox.value = state.macros;
        state.showFiles = message.showFiles !== false;
        applySettings();
        applyContext(message);
        editor.value = message.sample ? SAMPLE : (message.text || '');
        setName(message.name, message.dirty);
        render();
        editor.focus();
        break;
      case 'projects':
        renderProjects(message.list || [], message.root);
        break;
      case 'context':                          // project files changed; the editor keeps its text
        applyContext(message);
        setName(message.name, !!message.dirty);
        scheduleRender(0);
        break;
      case 'tree':
        renderTree(message.tree, message.current, message.main);
        break;
      case 'load':
        applyContext(message);
        editor.value = message.text || '';
        editor.setSelectionRange(0, 0);      // start at the top, not where the value ended
        editor.focus();
        editor.scrollTop = 0;
        preview.scrollTop = 0;
        setName(message.name, !!message.dirty);
        render();
        if (pendingJump) {                     // opened to show a place found from the preview
          const jump = pendingJump;
          pendingJump = null;
          if (jump.path === (message.current || '')) setTimeout(() => revealRange(jump.start, jump.end), 30);
        }
        break;
      case 'importResult':
        importStatus(message.text, !message.ok);
        if (message.ok) setTimeout(() => { templatesBox.hidden = true; }, 600);
        break;
      case 'importPick': {
        const list = $('#pick-list');
        list.replaceChildren();
        for (const path of message.files || []) {
          const button = document.createElement('button');
          button.className = 'template';
          button.textContent = path;
          button.addEventListener('click', () => {
            importStatus('Importing ' + path + '…');
            post({ cmd: 'importChoose', path });
          });
          list.append(button);
        }
        $('#pick').hidden = false;
        importStatus('');
        break;
      }
      case 'saved':
        setName(message.name, false);
        toast('Saved ' + message.name);
        break;
      case 'toast':
        toast(message.text);
        break;
    }
  });
  post({ cmd: 'ready' });
} else {
  // Opened in a plain browser (for testing): no host, start with the sample.
  state.macros = '\\newcommand{\\R}{\\mathbb{R}}';
  macrosBox.value = state.macros;
  applySettings();
  editor.value = SAMPLE;
  render();
}
