// Builds the Unit 7 simplified notes packet (student + answer key) as HTML and PDF.
// Usage: node build.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// ---------- small helpers ----------
const fr = (n, d) => `<span class="fr"><span>${n}</span><span>${d}</span></span>`;
const ans = (h) => `<span class="ans">${h}</span>`;
const step = (n, label, math) =>
  `<div class="step"><span class="sn">${n}</span><span class="sl">${label}</span><span class="sm">${math}</span></div>`;

const yn2 = (sf, name) => `${sf}, ${name}`;
// answers collected for the "Check your answers" strip shown under each Your Turn in the student copy
let CHK = [];
const chk = (num, a) => { CHK.push(`<span><b>${num}.</b> ${a}</span>`); return ''; };
function checkStrip() {
  const long = CHK.join(' ').replace(/<[^>]+>/g, '').length > 120;
  const out = CHK.length ? `<div class="chkans studentonly${long ? ' long' : ''}"><b>Check your answers:</b> ${CHK.join('')}</div>` : '';
  CHK = [];
  return out;
}
function prob(num, q, a, { h = 110, wide = false, w = '' } = {}) {
  chk(num, a);
  return `<div class="prob${wide ? ' wide' : ''}" style="min-height:${h}px">
    <div class="pq"><b>${num}.</b> ${q}</div>${w ? `<div class="work keyonly">${w}</div>` : ''}
    <div class="pa">${ans(a)}</div>
  </div>`;
}

function header(code, title) {
  return `<div class="hdr"><span class="code">${code}</span><span class="ttl">${title}</span></div>`;
}

function rule(big, formula, extra = '') {
  return `<div class="rule"><div class="rbig">${big}</div>${formula ? `<div class="rf">${formula}</div>` : ''}${extra}</div>`;
}

const watch = (inner) => `<div class="watch"><div class="tag">Watch Me</div>${inner}</div>`;
const turn = (inner, cols = 3) => `<div class="turn"><div class="tag">Your Turn</div><div class="grid c${cols}">${inner}</div>${checkStrip()}</div>`;
const result = (h) => `<div class="result">Answer: <span class="boxed">${h}</span></div>`;

// circle-the-choice, with the right one circled in the key
const choices = (opts, correct) =>
  `<span class="choices">${opts.map((o) => `<span class="ch${o === correct ? ' ok' : ''}">${o}</span>`).join(' ')}</span>`;

// ---------- graph (SVG) ----------
function graph({ xmin = -5, xmax = 5, ymin = -1, ymax = 10, w = 230, h = 230, fn = null, pts = [], color = '#1a73e8',
  keyOnly = false, labels = true }) {
  const sx = (x) => ((x - xmin) / (xmax - xmin)) * w;
  const sy = (y) => h - ((y - ymin) / (ymax - ymin)) * h;
  let g = '';
  for (let x = xmin; x <= xmax; x++) g += `<line x1="${sx(x)}" y1="0" x2="${sx(x)}" y2="${h}" class="gl"/>`;
  for (let y = ymin; y <= ymax; y++) g += `<line x1="0" y1="${sy(y)}" x2="${w}" y2="${sy(y)}" class="gl"/>`;
  g += `<line x1="0" y1="${sy(0)}" x2="${w}" y2="${sy(0)}" class="ax"/>`;
  g += `<line x1="${sx(0)}" y1="0" x2="${sx(0)}" y2="${h}" class="ax"/>`;
  if (labels) {
    for (let x = xmin; x <= xmax; x++) if (x !== 0 && x % 2 === 0) g += `<text x="${sx(x)}" y="${sy(0) + 11}" class="tk" text-anchor="middle">${x}</text>`;
    for (let y = ymin; y <= ymax; y++) if (y !== 0 && y % 2 === 0) g += `<text x="${sx(0) - 4}" y="${sy(y) + 3}" class="tk" text-anchor="end">${y}</text>`;
  }
  let curve = '';
  if (fn) {
    let d = '';
    let pen = false;
    for (let i = 0; i <= 400; i++) {
      const x = xmin + ((xmax - xmin) * i) / 400;
      const y = fn(x);
      if (y > ymax + 0.5 || y < ymin - 0.5 || !isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)} `;
      pen = true;
    }
    curve += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
  }
  for (const [x, y] of pts) curve += `<circle cx="${sx(x)}" cy="${sy(y)}" r="3.5" fill="${color}"/>`;
  return `<svg class="graph" width="${w}" height="${h}" viewBox="-2 -2 ${w + 4} ${h + 4}">${g}<g class="${keyOnly ? 'keyonly' : ''}">${curve}</g></svg>`;
}

// x/y table; ys may be hidden (answers)
function table(xs, ys, { hide = false, notes = null } = {}) {
  const rows = xs.map((x, i) => `<tr><td>${x}</td><td>${hide ? ans(ys[i]) : ys[i]}</td>${notes ? `<td class="nt">${notes[i] ?? ''}</td>` : ''}</tr>`).join('');
  return `<table class="xy"><tr><th>x</th><th>y</th>${notes ? '<th class="nt"></th>' : ''}</tr>${rows}</table>`;
}


// ---------- Unit 7 helpers ----------
// multiplication box. top/left = headers, cells = 2D array, tint = 2D array of color classes (k1..k4) for like terms
function box({ top, left, cells, tint = null, hide = false, small = false }) {
  const head = `<tr><th class="corner"></th>${top.map((t) => `<th>${t}</th>`).join('')}</tr>`;
  const body = left.map((l, r) => `<tr><th>${l}</th>${cells[r].map((c, j) => `<td class="${tint ? tint[r][j] : ''}">${hide ? ans(c) : c}</td>`).join('')}</tr>`).join('');
  return `<table class="mbox${small ? ' sm' : ''}">${head}${body}</table>`;
}
// fill-in line with an answer
const fill = (a, w = 150) => `<span class="ln" style="min-width:${w}px">${ans(a)}</span>`;
const sup = (n) => `<sup>${n}</sup>`;
// standard-form problem (row layout)
function sfProb(num, q, yn, sf, lc, deg) {
  chk(num, `${yn}, LC ${lc}, degree ${deg}${yn === 'No' ? `, ${sf}` : ''}`);
  return `<div class="sfp">
    <div class="pq"><b>${num}.</b> ${q}</div>
    <div class="sfrow">
      <span>Standard form? ${choices(['Yes', 'No'], yn)}</span>
      <span>Leading coef: ${fill(lc, 60)}</span>
      <span>Degree: ${fill(deg, 50)}</span>
    </div>
    <div class="sfrow"><span>Standard form: ${fill(sf, 330)}</span></div>
  </div>`;
}
// classify problem
function clProb(num, q, sf, name, h = 150) {
  chk(num, yn2(sf, name));
  return `<div class="prob" style="min-height:${h}px">
    <div class="pq"><b>${num}.</b> ${q}</div>
    <div class="cl"><div>Standard form: ${fill(sf, 190)}</div><div>Name: ${fill(name, 220)}</div></div>
  </div>`;
}
// solutions line for ZPP
const sols = (a, w = 200) => `<div class="pa sol">${ans(a)}</div>`;

// rainbow (double distribution) diagram for (x − 4)(x + 3)
const rainbow = (sc = 1.35) => {
  const T = (x, t) => `<text x="${x}" y="72" text-anchor="middle" font-size="22" font-weight="600" fill="currentColor">${t}</text>`;
  const lab = (x, y, n) => `<circle cx="${x}" cy="${y}" r="8" fill="#1f3a5f"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${n}</text>`;
  const arc = (d, c) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="2"/>`;
  return `<svg class="rainbow" width="${180 * sc}" height="${130 * sc}" viewBox="0 0 180 130" font-family="Lexend, sans-serif">
  ${arc('M24,50 Q63,14 102,50', '#1a73e8')}${arc('M24,50 Q77,-12 130,50', '#1a73e8')}
  ${arc('M54,80 Q78,112 102,80', '#c62828')}${arc('M54,80 Q92,128 130,80', '#c62828')}
  ${lab(63, 32, 1)}${lab(77, 19, 2)}${lab(78, 96, 3)}${lab(92, 104, 4)}
  ${T(10, '(')}${T(24, 'x')}${T(54, '− 4')}${T(76, ')')}${T(88, '(')}${T(102, 'x')}${T(130, '+ 3')}${T(152, ')')}</svg>`;
};

// ---------- pages ----------
// mascot: announces each quiz and test
const MASCOT = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '..', 'mascot.png')).toString('base64')}`;
const quiz = (code, name, kind = 'Quiz') => `<div class="quiz"><img src="${MASCOT}" alt=""><div class="bub"><div class="bt">${kind} time!</div><div class="bn">${code} &nbsp;${name}</div><div>Stop here. Ask your teacher for the ${kind.toLowerCase()}.</div><div class="by">– Larry the Linear Lemur</div></div></div>`;

const pages = [];

// Cover
pages.push(`
<div class="topline"><span>Foundations Alg 1 Sem 2</span><span>Name: ______________________ &nbsp; Period: ____</span></div>
<div class="cover">
  <div class="unit">Unit 7</div>
  <div class="utitle">Polynomials</div>
</div>
<div class="two">
  <div>
    <h3>What's in this unit</h3>
    <table class="toc">
      <tr><td>7.1</td><td>Vocabulary, Adding &amp; Subtracting</td><td>p. 2</td></tr>
      <tr><td>7.2</td><td>Multiplying &amp; Special Products</td><td>p. 5</td></tr>
      <tr class="dim"><td>7.3</td><td>Review</td><td></td></tr>
      <tr class="star"><td>7.4</td><td>Quiz 1</td><td></td></tr>
      <tr><td>7.5</td><td>GCF &amp; Zero Product Property</td><td>p. 8</td></tr>
      <tr><td>7.6</td><td>Factor by Grouping &amp; Solving</td><td>p. 10</td></tr>
      <tr class="dim"><td>7.7</td><td>Review</td><td></td></tr>
      <tr class="star"><td>7.8</td><td>Quiz 2</td><td></td></tr>
      <tr><td>7.9</td><td>Factoring Trinomials</td><td>p. 12</td></tr>
      <tr><td>★</td><td>Unit 7 Summary</td><td>p. 15</td></tr>
      <tr class="dim"><td>7.10</td><td>Review: Factoring &amp; Solving</td><td></td></tr>
      <tr class="dim"><td>7.11</td><td>Review for Test</td><td></td></tr>
      <tr class="star"><td>7.12</td><td>Unit 7 Test</td><td></td></tr>
    </table>
  </div>
  <div>
    <h3>Is my answer done?</h3>
    <ul class="check">
      <li>Like terms are <b>combined</b></li>
      <li>In <b>standard form</b> (biggest exponent first)</li>
      <li>Factoring? Took out the <b>GCF</b> first</li>
      <li>Check it: <b>multiply back</b> to get the start</li>
    </ul>
    <div class="quiz mini"><img src="${MASCOT}" alt=""><div class="bub"><b>I'm Larry the Linear Lemur!</b><br>See me? It's quiz or test time!</div></div>
  </div>
</div>
<h3 class="cs">Unit 7 Cheat Sheet</h3>
<div class="cards">
  <div class="card"><div class="cn">Add</div><div class="cw">Combine<br><b>like terms</b></div><div class="cm">3x + 5x = 8x</div></div>
  <div class="card"><div class="cn">Subtract</div><div class="cw"><b>Change every sign</b><br>in the 2nd ( )</div><div class="cm">−(x − 4)<br>= −x + 4</div></div>
  <div class="card"><div class="cn">Multiply</div><div class="cw">Every term times<br><b>every term</b> (box!)</div><div class="cm">(x+2)(x+3)<br>= x<sup>2</sup>+5x+6</div></div>
  <div class="card"><div class="cn">Factor</div><div class="cw"><b>Un-multiply.</b><br>GCF first!</div><div class="cm">6x + 9<br>= 3(2x + 3)</div></div>
  <div class="card"><div class="cn">ZPP</div><div class="cw">= 0? Set <b>each</b><br>factor = 0</div><div class="cm">x(x − 5) = 0<br>x = 0, 5</div></div>
</div>
`);

// 7.1 A: vocabulary + standard form
pages.push(`
${header('7.1', 'Polynomial in Standard Form')}
<div class="polyex">
  <div class="pbig"><span class="t lead"><span class="lc">5</span>x<sup class="dg">4</sup></span><span class="t">− 3x<sup>2</sup></span><span class="t">+ x</span><span class="t const">− 7</span></div>
  <div class="small center">This polynomial has <b>4 terms</b> (pieces split by + and −)</div>
</div>
<table class="vocab">
  <tr><td>Term</td><td>One piece: a number, a variable, or both</td><td>5x<sup>4</sup>, &nbsp;−3x<sup>2</sup>, &nbsp;x, &nbsp;−7</td></tr>
  <tr><td>Like terms</td><td>Same variable <b>and</b> same exponent</td><td>6x<sup>4</sup> &amp; 3x<sup>4</sup> ✓ &nbsp;&nbsp; 6x<sup>2</sup> &amp; 3x ✗</td></tr>
  <tr><td>Standard form</td><td><b>Biggest exponent first</b>, then go down</td><td>5x<sup>4</sup> − 3x<sup>2</sup> + x − 7</td></tr>
  <tr><td>Degree</td><td>The <b>biggest exponent</b></td><td>degree = <b class="hl">4</b></td></tr>
  <tr><td>Leading coef.</td><td>The number in front of the <b>first term when in standard form</b></td><td>leading coef. = <b class="hl">5</b></td></tr>
  <tr><td>Constant</td><td>Just a number, no variable</td><td>constant = <b class="hl">−7</b></td></tr>
</table>
${watch(`
  <div class="prob-title">5 + 2x − 3x<sup>2</sup> − 7x<sup>3</sup> &nbsp;<span class="small">Is it in standard form?</span></div>
  ${step(1, 'Biggest exponent first?', 'No — the 5 has no x, so it goes <b>last</b>')}
  ${step(2, 'Re-order. The sign stays with its term!', '−7x<sup>3</sup> − 3x<sup>2</sup> + 2x + 5')}
  ${step(3, 'Leading coefficient &amp; degree', 'leading coef. = −7 &nbsp;&nbsp; degree = 3')}
  ${result('−7x<sup>3</sup> − 3x<sup>2</sup> + 2x + 5')}
`)}
<div class="turn"><div class="tag">Your Turn</div>
  ${sfProb(1, '7x<sup>3</sup> − 3x<sup>2</sup> + ' + fr(1, 2) + 'x + 5', 'Yes', '7x<sup>3</sup> − 3x<sup>2</sup> + ½x + 5', '7', '3')}
  ${sfProb(2, 'a<sup>3</sup> − 4a<sup>7</sup> + 9 − ' + fr(2, 3) + 'a<sup>12</sup>', 'No', '−⅔a<sup>12</sup> − 4a<sup>7</sup> + a<sup>3</sup> + 9', '−⅔', '12')}
  ${checkStrip()}
</div>
`);

// 7.1 B: classifying
pages.push(`
${header('7.1', 'Classifying Polynomials')}
<div class="rule"><div class="rbig">Name it by <u>degree</u>, then by <u>number of terms</u>.</div><div class="why">Always put it in standard form first. &nbsp; Example: &nbsp; 5x<sup>2</sup> − 2x + 1 &rarr; <b>quadratic trinomial</b></div></div>
<div class="nametabs">
  <table class="ntab">
    <tr><th colspan="3">By DEGREE (biggest exponent)</th></tr>
    <tr><td>0</td><td><b>Constant</b></td><td>5</td></tr>
    <tr><td>1</td><td><b>Linear</b></td><td>5x</td></tr>
    <tr><td>2</td><td><b>Quadratic</b></td><td>5x<sup>2</sup></td></tr>
    <tr><td>3</td><td><b>Cubic</b></td><td>5x<sup>3</sup></td></tr>
    <tr><td>4</td><td><b>Quartic</b></td><td>5x<sup>4</sup></td></tr>
    <tr><td>5</td><td><b>Quintic</b></td><td>5x<sup>5</sup></td></tr>
    <tr><td>6+</td><td><b>6th degree</b>, 7th degree…</td><td>5x<sup>6</sup></td></tr>
  </table>
  <table class="ntab">
    <tr><th colspan="3">By # of TERMS</th></tr>
    <tr><td>1</td><td><b>Monomial</b></td><td>3x<sup>4</sup></td></tr>
    <tr><td>2</td><td><b>Binomial</b></td><td>2n + 5</td></tr>
    <tr><td>3</td><td><b>Trinomial</b></td><td>5x<sup>2</sup> − 2x + 1</td></tr>
    <tr><td>4+</td><td><b>Polynomial</b> with ___ terms</td><td>x<sup>3</sup>+x<sup>2</sup>+x+1</td></tr>
  </table>
</div>
${watch(`
  <div class="prob-title">3x + 5x<sup>2</sup> − 7x − 2x<sup>2</sup></div>
  ${step(1, 'Combine like terms', '5x<sup>2</sup> − 2x<sup>2</sup> = 3x<sup>2</sup> &nbsp;&nbsp; 3x − 7x = −4x')}
  ${step(2, 'Standard form', '3x<sup>2</sup> − 4x')}
  ${step(3, 'Degree 2 &rarr; ? &nbsp; 2 terms &rarr; ?', 'quadratic &nbsp;·&nbsp; binomial')}
  ${result('quadratic binomial')}
`)}
${turn(`
  ${clProb(1, 'x<sup>2</sup> − 2x − 8', 'x<sup>2</sup> − 2x − 8', 'quadratic trinomial')}
  ${clProb(2, '2x + 3', '2x + 3', 'linear binomial')}
  ${clProb(3, 'x + 7x<sup>4</sup> − 3x<sup>2</sup> − 5 + 6x<sup>3</sup>', '7x<sup>4</sup>+6x<sup>3</sup>−3x<sup>2</sup>+x−5', 'quartic poly. w/ 5 terms')}
  ${clProb(4, 'y<sup>3</sup> − 2y<sup>5</sup> − 8y<sup>2</sup> − y + y<sup>3</sup> + 7y<sup>5</sup> + y', '5y<sup>5</sup> + 2y<sup>3</sup> − 8y<sup>2</sup>', 'quintic trinomial')}
`, 2)}
`);

// 7.1 C: adding & subtracting
pages.push(`
${header('7.1', 'Adding &amp; Subtracting Polynomials')}
<div class="compare">
  <div class="cmp lin">
    <div class="ch1">ADDING</div>
    <div class="cbig">Drop the ( ) and <b>combine like terms</b></div>
  </div>
  <div class="cmp dec">
    <div class="ch1">SUBTRACTING</div>
    <div class="cbig"><b>Change every sign</b> in the 2nd ( ), then add</div>
  </div>
</div>
${watch(`
  <div class="vs2">
    <div>
      <div class="prob-title">(2x<sup>3</sup> + 5x) + (3x − 6x<sup>3</sup>)</div>
      ${step(1, 'Drop the ( )', '2x<sup>3</sup> + 5x + 3x − 6x<sup>3</sup>')}
      ${step(2, 'Combine like terms', '2x<sup>3</sup> − 6x<sup>3</sup> = −4x<sup>3</sup><br>5x + 3x = 8x')}
      ${result('−4x<sup>3</sup> + 8x')}
    </div>
    <div>
      <div class="prob-title">(a<sup>2</sup> − 3 + 3a<sup>3</sup>) <span class="red">−</span> (6a<sup>3</sup> − 5 + 7a<sup>2</sup>)</div>
      ${step(1, 'Change every sign', 'a<sup>2</sup> − 3 + 3a<sup>3</sup> <span class="red">− 6a<sup>3</sup> + 5 − 7a<sup>2</sup></span>')}
      ${step(2, 'Combine like terms', '3a<sup>3</sup> − 6a<sup>3</sup> = −3a<sup>3</sup><br>a<sup>2</sup> − 7a<sup>2</sup> = −6a<sup>2</sup><br>−3 + 5 = 2')}
      ${result('−3a<sup>3</sup> − 6a<sup>2</sup> + 2')}
    </div>
  </div>
`)}
<div class="note"><b>Tip:</b> Mark like terms with the same shape (underline, circle, box) so you don't miss any.</div>
${turn(`
  ${prob(1, '(4v − 2v<sup>3</sup> − 3v<sup>4</sup>) + (1 + 8v + 4v<sup>3</sup>)', '−3v<sup>4</sup> + 2v<sup>3</sup> + 12v + 1', { w: '−3v<sup>4</sup> + (−2v<sup>3</sup> + 4v<sup>3</sup>) + (4v + 8v) + 1', h: 175 })}
  ${prob(2, '(5x<sup>2</sup> + 2x − 1) + (x<sup>2</sup> − 6x + 4)', '6x<sup>2</sup> − 4x + 3', { w: '(5x<sup>2</sup> + x<sup>2</sup>) + (2x − 6x) + (−1 + 4)', h: 175 })}
  ${prob(3, '(x<sup>3</sup> − 2x<sup>2</sup> + 5) − (x<sup>3</sup> + 5x − 7)', '−2x<sup>2</sup> − 5x + 12', { w: 'x<sup>3</sup> − 2x<sup>2</sup> + 5 − x<sup>3</sup> − 5x + 7', h: 175 })}
  ${prob(4, '(4y<sup>2</sup> + 3y) − (y<sup>2</sup> − 2y + 6)', '3y<sup>2</sup> + 5y − 6', { w: '4y<sup>2</sup> + 3y − y<sup>2</sup> + 2y − 6', h: 175 })}
`, 2)}
`);

// 7.2 A: distributing + double distribution (box)
pages.push(`
${header('7.2', 'Multiplying Polynomials')}
${rule('Multiply <u>every</u> term by <u>every</u> term. Watch the signs!', '')}
${watch(`
  <div class="vs3">
    <div><div class="prob-title">5(3x − 2)</div><div class="mini">5 · 3x &nbsp;and&nbsp; 5 · (−2)</div><div class="boxed">15x − 10</div></div>
    <div><div class="prob-title">−(−4x + 2)</div><div class="mini">−1 · (−4x) &nbsp;and&nbsp; −1 · 2</div><div class="boxed">4x − 2</div></div>
  </div>
`)}
${watch(`
  <div class="prob-title">(x − 4)(x + 3) &nbsp;<span class="small">Two binomials? There's more than one way. Pick the one you like!</span></div>
  <div class="methods">
    <div class="meth">
      <div class="mh">Method A: Rainbow</div>
      <div class="mrow">${rainbow(0.95)}
        <div class="mlist">
          <div><span class="sn">1</span> x · x = x<sup>2</sup></div>
          <div><span class="sn">2</span> x · 3 = 3x</div>
          <div><span class="sn">3</span> −4 · x = −4x</div>
          <div><span class="sn">4</span> −4 · 3 = −12</div>
        </div></div>
      <div class="mres">x<sup>2</sup> + 3x − 4x − 12</div>
    </div>
    <div class="meth">
      <div class="mh">Method B: Box</div>
      <div class="mrow" style="justify-content:center">${box({ top: ['x', '+3'], left: ['x', '−4'], cells: [['x<sup>2</sup>', '3x'], ['−4x', '−12']], tint: [['', 'k1'], ['k1', '']] })}</div>
      <div class="small center" style="margin-top:4px">One ( ) on top, one on the side. Multiply to fill each square.</div>
    </div>
  </div>
  ${step('✓', 'Either way: combine like terms', '3x − 4x = −x')}
  ${result('x<sup>2</sup> − x − 12')}
`)}
${turn(`
  ${prob(1, '(n + 2)(n − 4)', 'n<sup>2</sup> − 2n − 8', { w: 'n<sup>2</sup> − 4n + 2n − 8', h: 146 })}
  ${prob(2, '(x − 3)(x + 3)', 'x<sup>2</sup> − 9', { w: 'x<sup>2</sup> + 3x − 3x − 9', h: 146 })}
  ${prob(3, '(2x<sup>2</sup> − 6)(5x<sup>2</sup> + 3)', '10x<sup>4</sup> − 24x<sup>2</sup> − 18', { w: '10x<sup>4</sup> + 6x<sup>2</sup> − 30x<sup>2</sup> − 18', h: 146 })}
  ${prob(4, '(3x + 1)(x − 5)', '3x<sup>2</sup> − 14x − 5', { w: '3x<sup>2</sup> − 15x + x − 5', h: 146 })}
`, 2)}
`);

// 7.2 B: special products
pages.push(`
${header('7.2', 'Special Products')}
${rule('Squared means <u>times itself</u>. Write it out twice!', '(x + 6)<sup>2</sup> = (x + 6)(x + 6)',
  `<div class="why"><span class="red"><b>Trap:</b></span> (x + 6)<sup>2</sup> is <b>NOT</b> x<sup>2</sup> + 36. &nbsp;Don't forget the middle term.</div>`)}
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">(x + 6)<sup>2</sup></div>
      ${step(1, 'Write it out twice', '(x + 6)(x + 6)')}
      ${step(2, 'Box it', 'x<sup>2</sup> + 6x + 6x + 36')}
      ${step(3, 'Combine like terms', '6x + 6x = 12x')}
      ${result('x<sup>2</sup> + 12x + 36')}
    </div>
    ${box({ top: ['x', '+6'], left: ['x', '+6'], cells: [['x<sup>2</sup>', '6x'], ['6x', '36']], tint: [['', 'k1'], ['k1', '']] })}
  </div>
`)}
${turn(`
  ${prob(1, '(n − 1)<sup>2</sup>', 'n<sup>2</sup> − 2n + 1', { w: '(n − 1)(n − 1)', h: 104 })}
  ${prob(2, '(c + 7)<sup>2</sup>', 'c<sup>2</sup> + 14c + 49', { w: '(c + 7)(c + 7)', h: 104 })}
  ${prob(3, '(3x − 5)<sup>2</sup>', '9x<sup>2</sup> − 30x + 25', { w: '(3x − 5)(3x − 5)', h: 104 })}
`)}
<div class="diffh"><u>Conjugates</u>: opposite middle signs. <b>NOT</b> the same as squaring!</div><div class="diff"><div><b>(x + 6)<sup>2</sup></b> = (x + 6)(x <b class="blu">+</b> 6)<br><span class="small">Same signs: middle terms <b>add</b></span><br><b>x<sup>2</sup> + 12x + 36</b></div><div class="ne">≠</div><div><b>(x + 6)(x <b class="red">−</b> 6)</b><br><span class="small">Opposite signs: middle terms <b>cancel</b></span><br><b>x<sup>2</sup> − 36</b></div></div>

${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">(x + 6)(x − 6)</div>
      ${step(1, 'Box it. Middle terms cancel!', 'x<sup>2</sup> <s>− 6x + 6x</s> − 36')}
            ${result('x<sup>2</sup> − 36')}
    </div>
    ${box({ top: ['x', '−6'], left: ['x', '+6'], cells: [['x<sup>2</sup>', '−6x'], ['6x', '−36']], tint: [['', 'k2'], ['k2', '']] })}
  </div>
`)}
${turn(`
  ${prob(4, '(x − 5)(x + 5)', 'x<sup>2</sup> − 25', { w: 'x<sup>2</sup> + 5x − 5x − 25', h: 104 })}
  ${prob(5, '(n + 8)(n − 8)', 'n<sup>2</sup> − 64', { w: 'n<sup>2</sup> − 8n + 8n − 64', h: 104 })}
  ${prob(6, '(2x − 3)(2x + 3)', '4x<sup>2</sup> − 9', { w: '4x<sup>2</sup> + 6x − 6x − 9', h: 104 })}
`)}
`);

// 7.2 C: expansion box + perimeter/area
pages.push(`
${header('7.2', 'Bigger Boxes, Perimeter &amp; Area')}
${watch(`
  <div class="prob-title">(3x + 2)(6x<sup>2</sup> − x + 4) &nbsp;<span class="small">More terms? Make the box bigger.</span></div>
  <div class="wgrid2">
    <div>
      ${step(1, 'Fill all 6 squares', '18x<sup>3</sup>, −3x<sup>2</sup>, 12x, 12x<sup>2</sup>, −2x, 8')}
      ${step(2, 'Combine like terms', '−3x<sup>2</sup> + 12x<sup>2</sup> = 9x<sup>2</sup><br>12x − 2x = 10x')}
      ${result('18x<sup>3</sup> + 9x<sup>2</sup> + 10x + 8')}
    </div>
    ${box({ top: ['6x<sup>2</sup>', '−x', '+4'], left: ['3x', '+2'], cells: [['18x<sup>3</sup>', '−3x<sup>2</sup>', '12x'], ['12x<sup>2</sup>', '−2x', '8']], tint: [['', 'k1', 'k2'], ['k1', 'k2', '']] })}
  </div>
`)}
${turn(`
  <div class="prob" style="min-height:150px"><div class="pq"><b>1.</b> (x + 2)(x<sup>2</sup> + 3x − 1)</div>
    <div class="row-ans">${box({ top: ['x<sup>2</sup>', '+3x', '−1'], left: ['x', '+2'], cells: [['x<sup>3</sup>', '3x<sup>2</sup>', '−x'], ['2x<sup>2</sup>', '6x', '−2']], hide: true, small: true })}
    <div class="pa">${ans('x<sup>3</sup> + 5x<sup>2</sup> + 5x − 2')}</div></div></div>${chk(1, 'x<sup>3</sup> + 5x<sup>2</sup> + 5x − 2')}
`, 1)}
<div class="compare">
  <div class="cmp lin">
    <div class="ch1">PERIMETER</div>
    <div class="cbig">Distance <b>around</b> &nbsp; P = 2L + 2W</div>
    <div class="kw">Units: m, cm, ft (not squared)</div>
  </div>
  <div class="cmp exp">
    <div class="ch1">AREA</div>
    <div class="cbig">Space <b>inside</b> &nbsp; A = L · W</div>
    <div class="kw">Units: <b>squared</b> &nbsp; m<sup>2</sup>, cm<sup>2</sup>, ft<sup>2</sup></div>
  </div>
</div>
<div class="watch pa-watch"><div class="tag">Watch Me</div>
  <div class="pa2">
    <div class="rect sm"><span class="rw">4x + 3 m</span><span class="rh">2x + 2 m</span></div>
    <div>
      <div class="pq"><b>Perimeter</b> &nbsp;<span class="small">P = 2L + 2W</span></div>
      <div class="step"><span class="sn">1</span><span class="sm">2(4x + 3) + 2(2x + 2)</span></div>
      <div class="step"><span class="sn">2</span><span class="sm">8x + 6 + 4x + 4</span></div>
      ${result('P = 12x + 10 m')}
    </div>
    <div>
      <div class="pq"><b>Area</b> &nbsp;<span class="small">A = L · W</span></div>
      <div class="step"><span class="sn">1</span><span class="sm">(4x + 3)(2x + 2)</span></div>
      <div class="step"><span class="sn">2</span><span class="sm">8x<sup>2</sup> + 8x + 6x + 6</span></div>
      ${result('A = 8x<sup>2</sup> + 14x + 6 m<sup>2</sup>')}
    </div>
  </div>
</div>
${turn(`
  <div class="prob" style="min-height:116px"><div class="pq"><b>2.</b> Find the <b>perimeter</b> and the <b>area</b> of this rectangle. Don't forget units!</div>
    <div class="pa-turn">
      <div class="rect sm"><span class="rw">3x + 5 ft</span><span class="rh">x + 4 ft</span></div>
      <div class="pa">Perimeter:<br>${ans('P = 8x + 18 ft')}</div>
      <div class="pa">Area:<br>${ans('A = 3x<sup>2</sup> + 17x + 20 ft<sup>2</sup>')}</div>
    </div></div>${chk(2, 'P = 8x + 18 ft · A = 3x<sup>2</sup> + 17x + 20 ft<sup>2</sup>')}
`, 1)}
`);

// 7.5 A: GCF
pages.push(`
${quiz('7.4', 'Quiz 1')}
<div style="border-top:2px dashed #bbb;margin:12px 0 16px"></div>
${header('7.5', 'Greatest Common Factor (GCF)')}
${rule('<u>Factoring</u> = un-multiplying. Pull out what <u>every</u> term shares.', '',
  `<div class="sn-rules"><span><b>Numbers:</b> biggest number that goes into all</span><span><b>Variables:</b> the <b>smallest</b> exponent</span></div>`)}
${watch(`
  <div class="prob-title">15x<sup>3</sup> + 20x<sup>2</sup> − 25x</div>
  ${step(1, 'Biggest number into 15, 20, 25', '5')}
  ${step(2, 'Smallest exponent of x', 'x<sup>3</sup>, x<sup>2</sup>, x<sup>1</sup> &rarr; x')}
  ${step(3, 'GCF goes outside', '5x( &nbsp;&nbsp;&nbsp;&nbsp; )')}
  ${step(4, 'Divide each term by the GCF', fr('15x<sup>3</sup>', '5x') + ' = 3x<sup>2</sup> &nbsp; ' + fr('20x<sup>2</sup>', '5x') + ' = 4x &nbsp; ' + fr('−25x', '5x') + ' = −5')}
  ${result('5x(3x<sup>2</sup> + 4x − 5)')}
`)}
<div class="vs2 notes2">
  <div class="note"><b>More examples:</b><br>2n<sup>2</sup> − 6 = 2(n<sup>2</sup> − 3) &nbsp;&nbsp;&nbsp; 2n<sup>2</sup> − n = n(2n − 1)</div>
  <div class="note"><b>Whole term pulled out?</b> Leave a <b>1</b>.<br>c<sup>3</sup> + c<sup>2</sup> + c = c(c<sup>2</sup> + c + <b>1</b>)</div>
</div>
${turn(`
  ${prob(1, '3n<sup>3</sup> − 12n<sup>2</sup>', '3n<sup>2</sup>(n − 4)', { w: 'GCF = 3n<sup>2</sup>', h: 140 })}
  ${prob(2, '12a<sup>2</sup> − 6a + 9', '3(4a<sup>2</sup> − 2a + 3)', { w: 'GCF = 3 (9 has no a)', h: 140 })}
  ${prob(3, '10x<sup>3</sup> + 12x<sup>2</sup> + 18x', '2x(5x<sup>2</sup> + 6x + 9)', { w: 'GCF = 2x', h: 140 })}
  ${prob(4, '20x<sup>4</sup> + 10x<sup>2</sup>', '10x<sup>2</sup>(2x<sup>2</sup> + 1)', { w: 'GCF = 10x<sup>2</sup>', h: 140 })}
`, 2)}
`);

// 7.5 B: ZPP
pages.push(`
${header('7.5', 'Zero Product Property (ZPP)')}
${rule('If a · b = 0, then a = 0 <u>or</u> b = 0.', '',
  `<div class="why">Two things multiply to 0? One of them <b>has</b> to be 0. &nbsp; So set <b>each factor = 0</b> and solve.</div>`)}
${watch(`
  <div class="exs">
    <div class="exbox">
      <div class="exl">Example A</div>
      <div class="prob-title">(n − 7)(n + 1) = 0</div>
      <div class="split"><div>n − 7 = 0<br><span class="small">+7 &nbsp; +7</span><br><b>n = 7</b></div><div>n + 1 = 0<br><span class="small">−1 &nbsp; −1</span><br><b>n = −1</b></div></div>
      <div class="exa">n = 7, −1</div>
    </div>
    <div class="exbox">
      <div class="exl">Example B</div>
      <div class="prob-title">n(2n + 3)(n − 5) = 0</div>
      <div class="split three"><div>n = 0<br><br><b>n = 0</b></div><div>2n + 3 = 0<br>2n = −3<br><b>n = −${fr(3, 2)}</b></div><div>n − 5 = 0<br><br><b>n = 5</b></div></div>
      <div class="exa">n = 0, −${fr(3, 2)}, 5 <span class="small">(3 factors &rarr; 3 answers!)</span></div>
    </div>
  </div>
`)}
${turn(`
  ${prob(1, '(x + 3)(4x − 1) = 0', 'x = −3, ' + fr(1, 4), { w: 'x + 3 = 0 | 4x − 1 = 0', h: 140 })}
  ${prob(2, 'x(x − 4)(x + 1) = 0', 'x = 0, 4, −1', { w: 'x = 0 | x − 4 = 0 | x + 1 = 0', h: 140 })}
  ${prob(3, '(x − 2)(x + 9) = 0', 'x = 2, −9', { w: 'x − 2 = 0 | x + 9 = 0', h: 140 })}
`)}
</div>
<h3 class="sub">Not factored yet? Factor first (GCF), then ZPP.</h3>
${watch(`
  <div class="prob-title">4x<sup>2</sup> + 12x = 0</div>
  ${step(1, 'Factor out the GCF', '4x(x + 3) = 0')}
  ${step(2, 'Set each factor = 0', '4x = 0 &nbsp;&nbsp;|&nbsp;&nbsp; x + 3 = 0')}
  ${result('x = 0, &nbsp;x = −3')}
`)}
${turn(`
  ${prob(4, '3x<sup>2</sup> + 18x = 0', 'x = 0, −6', { w: '3x(x + 6) = 0', h: 120 })}
  ${prob(5, '5x<sup>2</sup> − 10x = 0', 'x = 0, 2', { w: '5x(x − 2) = 0', h: 120 })}
`, 2)}
`);

// 7.6 A: factor by grouping
pages.push(`
${header('7.6', 'Factor by Grouping')}
${rule('<u>4 terms</u>? Factor by grouping.', '',
  `<div class="steps3 inrule"><span><b>1</b> Split into 2 groups</span><span><b>2</b> GCF out of each group</span><span><b>3</b> Pull out the matching ( )</span></div>`)}
${watch(`
  <div class="prob-title">6n<sup>3</sup> + 3n<sup>2</sup> + 8n + 4</div>
  ${step(1, 'Split into 2 groups', '(6n<sup>3</sup> + 3n<sup>2</sup>) + (8n + 4)')}
  ${step(2, 'GCF out of each group', '3n<sup>2</sup><span class="k1">(2n + 1)</span> + 4<span class="k1">(2n + 1)</span>')}
  ${step(3, 'Matching ( ) comes out once', '(3n<sup>2</sup> + 4)<span class="k1">(2n + 1)</span>')}
  ${result('(3n<sup>2</sup> + 4)(2n + 1)')}
`)}
<div class="note"><b>3rd term negative?</b> Pull out a <b>negative</b> GCF so the ( ) match:<br>20x<sup>3</sup> − 12x<sup>2</sup> <b>− 15x + 9</b> &rarr; 4x<sup>2</sup>(5x − 3) <b>− 3</b>(5x − 3)</div>
${turn(`
  ${prob(1, '20x<sup>3</sup> − 12x<sup>2</sup> − 15x + 9', '(4x<sup>2</sup> − 3)(5x − 3)', { w: '4x<sup>2</sup>(5x − 3) − 3(5x − 3)', h: 162 })}
  ${prob(2, 'x<sup>3</sup> + x<sup>2</sup> + x + 1', '(x<sup>2</sup> + 1)(x + 1)', { w: 'x<sup>2</sup>(x + 1) + 1(x + 1)', h: 162 })}
  ${prob(3, '6x<sup>3</sup> − 9x<sup>2</sup> + 4x − 6', '(3x<sup>2</sup> + 2)(2x − 3)', { w: '3x<sup>2</sup>(2x − 3) + 2(2x − 3)', h: 162 })}
  ${prob(4, '7x<sup>3</sup> − 4x<sup>2</sup> + 7x − 4', '(x<sup>2</sup> + 1)(7x − 4)', { w: 'x<sup>2</sup>(7x − 4) + 1(7x − 4)', h: 162 })}
`, 2)}
<div class="turn"><div class="tag">Challenge</div>
  <div class="prob" style="min-height:100px;border:none"><div class="pq"><b>5.</b> 12x<sup>5</sup> + 4x<sup>4</sup> − 42x<sup>3</sup> − 14x<sup>2</sup> &nbsp;<span class="small">Hint: take out the GCF of all 4 terms first.</span></div><div class="pa">${ans('2x<sup>2</sup>(2x<sup>2</sup> − 7)(3x + 1)')}</div></div>${chk(5, '2x<sup>2</sup>(2x<sup>2</sup> − 7)(3x + 1)')}${checkStrip()}
</div>
`);

// 7.6 B: solving with grouping + ZPP
pages.push(`
${header('7.6', 'Solving with Grouping &amp; ZPP')}
<div class="steps3"><span><b>1</b> Factor (grouping)</span><span><b>2</b> Set each factor = 0</span><span><b>3</b> Solve each one</span></div>
${watch(`
  <div class="vs2">
    <div>
      <div class="prob-title">2x(x − 3) + 7(x − 3) = 0</div>
      ${step(1, 'Pull out ( )', '(2x + 7)(x − 3) = 0')}
      ${step(2, 'Each = 0', '2x + 7 = 0 &nbsp;|&nbsp; x − 3 = 0')}
      ${step(3, 'Solve', '2x = −7 &nbsp;|&nbsp; x = 3')}
      ${result('x = −' + fr(7, 2) + ', &nbsp;3')}
    </div>
    <div>
      <div class="prob-title">3x<sup>2</sup> + 12x + 5x + 20 = 0</div>
      ${step(1, 'GCF each group', '3x(x + 4) + 5(x + 4) = 0')}
      ${step(2, 'Pull out the ( )', '(3x + 5)(x + 4) = 0')}
      ${step(3, 'Each = 0, solve', '3x = −5 &nbsp;|&nbsp; x = −4')}
      ${result('x = −' + fr(5, 3) + ', &nbsp;−4')}
    </div>
  </div>
`)}
${turn(`
  ${prob(1, 'x(x + 9) − 8(x + 9) = 0', 'x = 8, −9', { w: '(x − 8)(x + 9) = 0<br>x − 8 = 0 | x + 9 = 0', h: 220 })}
  ${prob(2, 'x(x − 5) + 2(x − 5) = 0', 'x = 5, −2', { w: '(x + 2)(x − 5) = 0<br>x + 2 = 0 | x − 5 = 0', h: 220 })}
  ${prob(3, '4x<sup>2</sup> − 8x − 3x + 6 = 0', 'x = ' + fr(3, 4) + ', 2', { w: '4x(x − 2) − 3(x − 2) = 0<br>(4x − 3)(x − 2) = 0', h: 220 })}
  ${prob(4, 'x<sup>2</sup> + 3x + 4x + 12 = 0', 'x = −3, −4', { w: 'x(x + 3) + 4(x + 3) = 0<br>(x + 4)(x + 3) = 0', h: 220 })}
`, 2)}
${quiz('7.8', 'Quiz 2')}
`);

// 7.9 A: a = 1
pages.push(`
${header('7.9', 'Factoring Trinomials when a = 1')}
${rule('x<sup>2</sup> + bx + c &nbsp;&rarr;&nbsp; (x + __)(x + __)', '',
  `<div class="why">Find two numbers that <b>multiply to c</b> and <b>add to b</b>. They go right into the ( ).</div>`)}
<div class="signs"><div><b>c is +</b> &rarr; same signs<br><span class="small">both + if b is +, both − if b is −</span></div><div><b>c is −</b> &rarr; different signs<br><span class="small">one +, one −</span></div></div>
${watch(`
  <div class="exs">
    <div class="exbox">
      <div class="exl">Example A</div>
      <div class="prob-title">x<sup>2</sup> + 5x + 6</div>
      <div class="exrow"><table class="ftab"><tr><th>× to 6</th><th>+</th></tr><tr><td>1, 6</td><td>7</td></tr><tr class="win"><td>2, 3</td><td>5 ✓</td></tr></table>
      <div class="small">Multiply to 6<br>Add to 5<br>&rarr; <b>2 and 3</b></div></div>
      <div class="exa">(x + 2)(x + 3)</div>
    </div>
    <div class="exbox">
      <div class="exl">Example B</div>
      <div class="prob-title">x<sup>2</sup> − x − 12</div>
      <div class="exrow"><table class="ftab"><tr><th>× to −12</th><th>+</th></tr><tr><td>−6, 2</td><td>−4</td></tr><tr class="win"><td>−4, 3</td><td>−1 ✓</td></tr><tr><td>4, −3</td><td>1</td></tr></table>
      <div class="small">Multiply to −12<br>Add to −1<br>&rarr; <b>−4 and 3</b></div></div>
      <div class="exa">(x − 4)(x + 3)</div>
    </div>
  </div>
  <div class="small center">Check: multiply it back. (x + 2)(x + 3) = x<sup>2</sup> + 3x + 2x + 6 = x<sup>2</sup> + 5x + 6 ✓</div>
`)}
${turn(`
  ${prob(1, 'x<sup>2</sup> + 7x + 10', '(x + 2)(x + 5)', { w: '× to 10, + to 7 → 2 and 5', h: 172 })}
  ${prob(2, 'x<sup>2</sup> − 8x + 15', '(x − 3)(x − 5)', { w: '× to 15, + to −8 → −3 and −5', h: 172 })}
  ${prob(3, 'x<sup>2</sup> + 2x − 15', '(x + 5)(x − 3)', { w: '× to −15, + to 2 → 5 and −3', h: 172 })}
  ${prob(4, 'x<sup>2</sup> − 5x − 14', '(x − 7)(x + 2)', { w: '× to −14, + to −5 → −7 and 2', h: 172 })}
`, 2)}
`);

// 7.9 B: a > 1 (ac method)
pages.push(`
${header('7.9', 'Factoring Trinomials when a &gt; 1')}
<div class="note center">ax<sup>2</sup> + bx + c with a number in front of x<sup>2</sup>? Use the <b>ac method</b>.</div>
<div class="acsteps">
  <div><span class="on">1</span>Standard form.<br><b>GCF</b> out first</div>
  <div><span class="on">2</span>Find <b>a · c</b></div>
  <div><span class="on">3</span>Two numbers:<br><b>× to ac</b>, <b>+ to b</b></div>
  <div><span class="on">4</span><b>Split</b> bx into<br>those two</div>
  <div><span class="on">5</span>Factor by<br><b>grouping</b></div>
</div>
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">3x<sup>2</sup> − 7x − 6 &nbsp;<span class="small">a = 3, b = −7, c = −6</span></div>
      ${step(1, 'Standard form? GCF?', 'Yes, it is in order · no GCF')}${step(2, 'a · c', '3 · (−6) = −18')}
      ${step(3, '× to −18, + to −7', '2 and −9 &nbsp;<span class="hint">(2 · −9 = −18, 2 + −9 = −7)</span>')}
      ${step(4, 'Split −7x', '3x<sup>2</sup> + 2x − 9x − 6')}
      ${step(5, 'Grouping', 'x(3x + 2) − 3(3x + 2)')}
      ${result('(x − 3)(3x + 2)')}
    </div>
    <table class="ftab"><tr><th>× to −18</th><th>+</th></tr>
      <tr><td>1, −18</td><td>−17</td></tr><tr><td>−1, 18</td><td>17</td></tr>
      <tr class="win"><td>2, −9</td><td>−7 ✓</td></tr><tr><td>−2, 9</td><td>7</td></tr>
      <tr><td>3, −6</td><td>−3</td></tr><tr><td>−3, 6</td><td>3</td></tr></table>
  </div>
`)}
${turn(`
  ${prob(1, '2x<sup>2</sup> + 7x + 3', '(2x + 1)(x + 3)', { w: 'ac = 6 → 6 and 1<br>2x<sup>2</sup> + 6x + x + 3<br>2x(x + 3) + 1(x + 3)', h: 185 })}
  ${prob(2, '3x<sup>2</sup> − 10x + 8', '(3x − 4)(x − 2)', { w: 'ac = 24 → −6 and −4<br>3x<sup>2</sup> − 6x − 4x + 8<br>3x(x − 2) − 4(x − 2)', h: 185 })}
  ${prob(3, '2x<sup>2</sup> − 5x − 3', '(2x + 1)(x − 3)', { w: 'ac = −6 → −6 and 1<br>2x<sup>2</sup> − 6x + x − 3<br>2x(x − 3) + 1(x − 3)', h: 185 })}
  ${prob(4, '2x<sup>2</sup> + 6x + 4 &nbsp;<span class="small">GCF first!</span>', '2(x + 1)(x + 2)', { w: '2(x<sup>2</sup> + 3x + 2)<br>× to 2, + to 3 → 1 and 2', h: 185 })}
`, 2)}
`);

// 7.9 B: factor and solve
pages.push(`
${header('7.9', 'Factor &amp; Solve')}
<div class="rule"><div class="rbig">Equation (= 0)? Factor, then use <u>ZPP</u>.</div></div>
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">4x<sup>2</sup> − 25 = 0 &nbsp;<span class="small">a = 4, b = 0, c = −25</span></div>
      ${step(1, 'a · c', '4 · (−25) = −100')}
      ${step(2, '× to −100, + to 0', '−10 and 10')}
      ${step(3, 'Split 0x', '4x<sup>2</sup> − 10x + 10x − 25 = 0')}
      ${step(4, 'Grouping', '2x(2x − 5) + 5(2x − 5) = 0')}
      ${step(5, 'Factored', '(2x + 5)(2x − 5) = 0')}
      ${step(6, 'ZPP', '2x + 5 = 0 &nbsp;|&nbsp; 2x − 5 = 0')}
      ${result('x = −' + fr(5, 2) + ', &nbsp;' + fr(5, 2))}
    </div>
    <div class="note" style="max-width:190px"><b>Notice:</b> (2x + 5)(2x − 5) are <b>conjugates</b>! A − with two perfect squares, like 4x<sup>2</sup> − 25, always factors this way.</div>
  </div>
`)}
${turn(`
  ${prob(1, '6x<sup>2</sup> − 23x + 10 = 0', 'x = ' + fr(10, 3) + ', ' + fr(1, 2), { w: 'ac = 60 → −20 and −3<br>2x(3x − 10) − 1(3x − 10) = 0<br>(2x − 1)(3x − 10) = 0', h: 226 })}
  ${prob(2, 'x<sup>2</sup> + 5x + 6 = 0', 'x = −2, −3', { w: '(x + 2)(x + 3) = 0', h: 226 })}
  ${prob(3, 'x<sup>2</sup> − 49 = 0', 'x = 7, −7', { w: 'Conjugates: (x + 7)(x − 7) = 0', h: 226 })}
  ${prob(4, '3x<sup>2</sup> + 10x − 8 = 0', 'x = ' + fr(2, 3) + ', −4', { w: 'ac = −24 → 12 and −2<br>3x(x + 4) − 2(x + 4) = 0<br>(3x − 2)(x + 4) = 0', h: 226 })}
`, 2)}
`);

// Summary
pages.push(`
${header('7', 'Unit 7 Summary')}
<div class="sumgrid">
  <div class="sbox">
    <div class="sh">Vocabulary</div>
    <p class="sbig">5x<sup>4</sup> − 3x<sup>2</sup> + x − 7</p>
    <p><b>Standard form:</b> biggest exponent first</p>
    <p><b>Degree</b> = 4 &nbsp; <b>Leading coef.</b> = 5</p>
    <p><b>Name:</b> degree + # of terms<br><span class="small">quadratic trinomial = degree 2, 3 terms</span></p>
  </div>
  <div class="sbox">
    <div class="sh">Add &amp; Subtract</div>
    <p><b>Add:</b> combine like terms</p>
    <p><b>Subtract:</b> change <b>every</b> sign in the <span style="white-space:nowrap">2nd ( ),</span> then add</p>
    <p class="small">(x<sup>2</sup> + 3) − (x<sup>2</sup> − 5) = x<sup>2</sup> + 3 − x<sup>2</sup> + 5 = 8</p>
  </div>
  <div class="sbox">
    <div class="sh">Multiply</div>
    <p>Every term × every term &nbsp;(use a box)</p>
    <p>(x + 3)<sup>2</sup> = (x + 3)(x + 3) = x<sup>2</sup> + 6x + 9</p>
    <p>Conjugates: (x + 6)(x − 6) = x<sup>2</sup> − 36</p>
    <p class="small">Perimeter: P = 2L + 2W (m) &nbsp;·&nbsp; Area: A = L · W (m<sup>2</sup>)</p>
  </div>
  <div class="sbox">
    <div class="sh">Zero Product Property</div>
    <p>a · b = 0 &rarr; a = 0 <b>or</b> b = 0</p>
    <p>(x − 7)(x + 1) = 0 &rarr; <b>x = 7, −1</b></p>
    <p class="small">Must be factored and = 0 first. The answers are where the graph crosses the x-axis.</p>
  </div>
  <div class="sbox full">
    <div class="sh">Which factoring tool?</div>
    <div class="flow">
      <div><span class="on">1</span><b>ALWAYS</b> check for a <b>GCF</b> first<br><span class="small">6x<sup>2</sup> + 9x = 3x(2x + 3)</span></div>
      <div class="arr">&rarr;</div>
      <div><span class="on">2</span><b>4 terms?</b> Grouping<br><span class="small">x<sup>2</sup>(x + 1) + 1(x + 1)</span></div>
      <div class="arr">&rarr;</div>
      <div><span class="on">3</span><b>3 terms?</b> ac method<br><span class="small">× to ac, + to b, split, group</span></div>
    </div>
    <p class="small center" style="margin-top:8px"><b>Check every answer:</b> multiply your factors back together — you should get what you started with.</p>
  </div>
</div>
${quiz('7.12', 'Unit 7 Test', 'Test')}
`);

// ---------- styles ----------
const css = `
@import url('https://fonts.googleapis.com/css2?family=Lexend:wght@300;400;600;700&family=Patrick+Hand&display=swap');
@page { size: Letter; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Lexend', sans-serif; color: #1d1d1f; font-size: 15.5px; line-height: 1.35; }
.page { width: 8.5in; height: 11in; padding: 0.45in 0.55in 0.5in; position: relative; page-break-after: always; overflow: hidden; }
.foot { position: absolute; bottom: 0.25in; left: 0.55in; right: 0.55in; display: flex; justify-content: space-between; font-size: 11.5px; color: #888; align-items: flex-end; }
.foot span:last-child { font-size: 20px; line-height: 1; font-weight: 800; color: #1f3a5f; }
sup { font-size: 0.68em; line-height: 0; }
s { text-decoration-thickness: 1.5px; text-decoration-color: #c62828; }

.hdr { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #1f3a5f; padding-bottom: 6px; margin-bottom: 12px; }
.hdr .code { background: #1f3a5f; color: #fff; font-weight: 700; padding: 3px 10px; border-radius: 6px; font-size: 18.4px; }
.hdr .ttl { font-size: 25.3px; font-weight: 700; color: #1f3a5f; }

.rule { border: 2.5px solid #1f3a5f; background: #eef3f9; border-radius: 10px; padding: 9px 14px; margin: 10px 0; text-align: center; }
.rbig { font-size: 19.5px; font-weight: 600; }
.rf { font-size: 23.0px; margin-top: 4px; }
.why { font-size: 14.4px; color: #444; margin-top: 5px; }
.rule u { text-decoration-thickness: 2px; }

.watch, .turn { position: relative; border-radius: 10px; padding: 16px 14px 8px; margin: 14px 0 8px; }
.watch { background: #f5f5f5; border: 1.5px solid #ccc; }
.turn { border: 2px dashed #1f3a5f; }
.tag { position: absolute; top: -11px; left: 12px; background: #1f3a5f; color: #fff; font-size: 13.2px; font-weight: 600; padding: 2px 10px; border-radius: 20px; letter-spacing: .5px; text-transform: uppercase; }
.watch .tag { background: #555; }
.prob-title { font-size: 21.8px; font-weight: 600; margin-bottom: 6px; }
.step { display: grid; grid-template-columns: 24px 250px 1fr; align-items: center; gap: 8px; padding: 4px 0; border-bottom: 1px dotted #ccc; }
.sn { width: 20px; height: 20px; border-radius: 50%; background: #1f3a5f; color: #fff; font-size: 12.6px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.sl { font-size: 14.4px; color: #444; }
.sm { font-size: 18.4px; }
.hint { font-size: 13.2px; color: #777; }
.result { margin-top: 7px; font-size: 16.1px; text-align: right; }
.boxed { display: inline-block; border: 2.5px solid #1f3a5f; border-radius: 6px; padding: 2px 10px; font-size: 20.7px; font-weight: 600; background: #fff; }

.grid { display: grid; gap: 10px; }
.grid.c3 { grid-template-columns: 1fr 1fr 1fr; }
.grid.c2 { grid-template-columns: 1fr 1fr; }
.prob { border: 1px solid #ddd; border-radius: 8px; padding: 6px 9px; position: relative; display: flex; flex-direction: column; justify-content: space-between; }
.pq { font-size: 18.4px; }
.pa { text-align: right; }
.work { font-family: 'Patrick Hand', cursive; color: #1565c0; font-size: 18px; line-height: 1.25; margin-top: 4px; flex: 1; }
.student .turn:has(.chkans) { padding-bottom: 11px; }
.student .turn:has(.chkans.long) { padding-bottom: 28px; }
.chkans { position: absolute; bottom: -11px; right: 14px; max-width: 88%; background: #fff; border: 1.5px solid #1f3a5f; border-radius: 12px; padding: 2px 10px; font-size: 11.5px; color: #333; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0 14px; }
.chkans b:first-child { color: #1f3a5f; }
.chkans span { white-space: nowrap; }
.key .studentonly { display: none; }
.idp { align-items: center; gap: 6px; }
.idp .pq { align-self: flex-start; }

.ans { font-family: 'Patrick Hand', cursive; color: #1565c0; font-size: 24.1px; }
.pa .ans { border: 2px solid #1565c0; border-radius: 6px; padding: 0 8px; display: inline-block; }
.student .ans { visibility: hidden; }
.choices { display: inline-flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.ch { border: 1px solid #bbb; border-radius: 20px; padding: 1px 7px; font-size: 13.2px; }
.key .ch.ok { border: 2.5px solid #1565c0; color: #1565c0; font-weight: 600; }
.student .keyonly { display: none; }

.fr { display: inline-flex; flex-direction: column; vertical-align: middle; text-align: center; line-height: 1.15; margin: 0 2px; }
.fr > span:first-child { border-bottom: 1.5px solid currentColor; padding: 0 3px 1px; }
.fr > span:last-child { padding-top: 1px; }

.warn { background: #fff7e0; border-left: 5px solid #f2a900; padding: 8px 12px; border-radius: 6px; font-size: 14.9px; }
.vs { display: flex; justify-content: center; gap: 22px; font-size: 18.4px; margin-top: 4px; }
.vs .or { color: #888; }
.vs2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
.vs2 .step { grid-template-columns: 24px 150px 1fr; }
.mini { font-size: 14.4px; color: #444; margin-bottom: 6px; }
.mini-h { font-weight: 600; color: #1f3a5f; margin-bottom: 4px; }
.conv { font-size: 18.4px; margin-top: 4px; }
.note { font-size: 14.4px; background: #f0f0f0; border-radius: 6px; padding: 6px 10px; margin: 6px 0; }
.center { text-align: center; }
.small { font-size: 13.8px; color: #555; }
h3.sub { margin: 14px 0 0; font-size: 17.2px; color: #1f3a5f; }

.basics { display: flex; align-items: center; gap: 26px; margin: 4px 0 10px; }
.bigex { position: relative; font-size: 62.1px; font-weight: 600; padding: 18px 60px 4px 50px; }
.bigex .e { font-size: 34.5px; color: #1565c0; }
.bigex .lbl { position: absolute; font-size: 12.6px; font-weight: 600; text-transform: uppercase; letter-spacing: .5px; }
.bigex .lb { left: 0; bottom: 12px; color: #444; }
.bigex .le { right: 0; top: 6px; color: #1565c0; }
.bx .eq { font-size: 25.3px; }

.order { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: #eef3f9; border: 2px solid #1f3a5f; border-radius: 10px; padding: 10px 14px; font-size: 14.9px; text-align: center; }
.order > div:not(.arr) { flex: 1; }
.order .arr { font-size: 25.3px; color: #1f3a5f; }
.on { display: inline-flex; width: 22px; height: 22px; border-radius: 50%; background: #1f3a5f; color: #fff; align-items: center; justify-content: center; font-weight: 700; margin-right: 4px; font-size: 13.8px; }

.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 8px; }
.cmp { border-radius: 10px; padding: 10px 12px; text-align: center; border: 2px solid; }
.cmp.lin { border-color: #2e7d32; background: #f1f8f1; }
.cmp.exp { border-color: #1a73e8; background: #eef4fd; }
.cmp.dec { border-color: #c62828; background: #fdf1f1; }
.ch1 { font-weight: 700; letter-spacing: 1px; font-size: 17.2px; }
.cbig { font-size: 18.4px; margin: 4px 0 6px; }
.cmrow { display: flex; justify-content: center; align-items: center; gap: 14px; }
.cfoot { font-size: 14.9px; margin-top: 4px; font-weight: 600; }
.kw { font-size: 14.4px; color: #444; }
.vars { display: flex; justify-content: space-between; font-size: 14.4px; background: #f5f5f5; border-radius: 6px; padding: 6px 12px; }

table.xy { border-collapse: collapse; font-size: 16.1px; }
table.xy th, table.xy td { border: 1.5px solid #555; padding: 2px 10px; text-align: center; min-width: 34px; height: 26px; }
table.xy th { background: #e8e8e8; }
table.xy .nt { border: none; text-align: left; font-size: 14.4px; color: #1f3a5f; min-width: 30px; }
table.xy .nt .ans { font-size: 19.5px; }
table.xy th.nt { background: none; }

svg.graph .gl { stroke: #d6d6d6; stroke-width: 1; }
svg.graph .ax { stroke: #333; stroke-width: 1.5; }
svg.graph .tk { font-size: 10.3px; fill: #666; font-family: 'Lexend', sans-serif; }

.sn-rules { display: flex; justify-content: center; gap: 22px; font-size: 14.9px; margin-top: 6px; }
.steps3 { display: flex; justify-content: space-between; font-size: 14.9px; background: #f5f5f5; border-radius: 6px; padding: 6px 12px; }
.steps3 b { display: inline-flex; width: 20px; height: 20px; border-radius: 50%; background: #1f3a5f; color: #fff; align-items: center; justify-content: center; font-size: 12.6px; margin-right: 4px; }
.wgrid { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: center; }
.pill { font-size: 13.8px; font-weight: 600; background: #e3f0e3; color: #2e7d32; border-radius: 20px; padding: 2px 8px; vertical-align: middle; }
.gdq { margin-top: 10px; font-size: 16.1px; }
.gdrow { display: grid; grid-template-columns: repeat(4, 1fr); text-align: center; gap: 8px; margin-top: 6px; font-size: 18.4px; }
.gdrow .choices { margin-top: 4px; }

.cmpq { display: flex; justify-content: space-around; font-size: 19.5px; margin: 22px 0 8px; }
.blank { display: inline-block; width: 44px; border-bottom: 1.5px solid #333; text-align: center; }

.ci { border: 1px solid #ddd; border-radius: 8px; padding: 6px 12px; margin-bottom: 8px; }
.cigrid { display: grid; grid-template-columns: 210px 1fr; gap: 14px; margin-top: 8px; font-size: 16.1px; }
.civars > div, .ciwork > div { margin-bottom: 7px; }
.ln { display: inline-block; min-width: 110px; border-bottom: 1.5px solid #333; text-align: center; }
.ln.wide { min-width: 250px; }
.ln .ans { font-size: 20.7px; }

.topline { display: flex; justify-content: space-between; font-weight: 600; font-size: 16.1px; }
.cover { text-align: center; margin: 40px 0 26px; }
.unit { font-size: 34.5px; color: #1f3a5f; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; }
.utitle { font-size: 73.6px; font-weight: 700; color: #1f3a5f; line-height: 1.1; }
.two { display: grid; grid-template-columns: 1.4fr 1fr; gap: 24px; }
h3 { color: #1f3a5f; font-size: 18.4px; margin: 0 0 8px; }
table.toc { border-collapse: collapse; width: 100%; font-size: 14.9px; }
table.toc td { padding: 4px 6px; border-bottom: 1px solid #e3e3e3; }
table.toc td:first-child { font-weight: 700; color: #1f3a5f; width: 38px; }
table.toc td:last-child { color: #1f3a5f; font-weight: 700; font-size: 16.5px; text-align: right; white-space: nowrap; }
table.toc tr.dim td { color: #999; }
table.toc tr.star td { font-weight: 700; }
ul.check { list-style: none; padding: 0; margin: 0; font-size: 15.5px; }
ul.check li { padding: 6px 0 6px 28px; position: relative; border-bottom: 1px solid #eee; }
ul.check li:before { content: ''; position: absolute; left: 2px; top: 7px; width: 14px; height: 14px; border: 2px solid #1f3a5f; border-radius: 3px; }
h3.cs { margin-top: 30px; }
.cards { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.card { border: 2px solid #1f3a5f; border-radius: 10px; padding: 8px 6px; text-align: center; display: flex; flex-direction: column; justify-content: space-between; min-height: 140px; }
.cn { font-weight: 700; color: #fff; background: #1f3a5f; border-radius: 6px; padding: 2px 0; font-size: 14.9px; }
.cw { font-size: 13.8px; margin: 8px 0; }
.cm { font-size: 19.5px; }

.sumgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.sbox { border: 2px solid #1f3a5f; border-radius: 10px; padding: 10px 14px; }
.sbox.full { grid-column: 1 / -1; }
.sbox .sh { font-weight: 700; color: #fff; background: #1f3a5f; display: inline-block; padding: 2px 12px; border-radius: 6px; margin-bottom: 8px; font-size: 16.1px; }
.sbox p { margin: 6px 0; font-size: 15.5px; }
.sbox .sbig { font-size: 20.7px; }
table.srules { width: 100%; border-collapse: collapse; font-size: 16.1px; }
table.srules td { padding: 7px 8px; border-bottom: 1px solid #e3e3e3; }
table.srules td:last-child { font-size: 19.5px; text-align: right; white-space: nowrap; }
.sorder { margin-top: 8px; font-size: 15.5px; background: #eef3f9; border-radius: 6px; padding: 6px 10px; }
.keybanner { position: absolute; top: 0.18in; right: 0.55in; color: #c62828; font-weight: 700; font-size: 12.6px; letter-spacing: 1px; }

/* ---- Unit 7 additions ---- */
.red { color: #c62828; }
.hl { color: #1565c0; }
table.mbox { border-collapse: collapse; font-size: 18.4px; }
table.mbox th { font-weight: 600; color: #1f3a5f; padding: 4px 10px; text-align: center; }
table.mbox th.corner { border: none; }
table.mbox td { border: 2px solid #333; min-width: 70px; height: 36px; text-align: center; padding: 2px 8px; background: #fff; }
table.mbox.sm td { min-width: 56px; height: 34px; font-size: 16px; }
table.mbox.sm .ans { font-size: 19px; }
table.mbox td.k1 { background: #fff1c4; }
table.mbox td.k2 { background: #d9ecff; }
span.k1 { background: #fff1c4; border-radius: 4px; padding: 0 2px; }
.wgrid2 { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: center; }
.wgrid2 .step { grid-template-columns: 24px 200px 1fr; }
.vs2 .step { grid-template-columns: 24px 104px 1fr; }
.vs2 .sm { font-size: 16.5px; }
.sbox p { font-size: 16.5px; }
.vs3 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; text-align: center; }
.vs3 .boxed { margin-top: 4px; }
.row-ans { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-top: 4px; }

.polyex { text-align: center; margin: 4px 0 8px; }
.pbig { font-size: 34px; font-weight: 600; display: inline-flex; gap: 10px; }
.pbig .t { border-bottom: 3px solid #9bb3cf; padding: 0 4px; }
.pbig .lc { color: #1565c0; }
.pbig .dg { color: #1565c0; }
.pbig .const { color: #2e7d32; }
table.vocab { width: 100%; border-collapse: collapse; font-size: 15px; margin-bottom: 4px; }
table.vocab td { padding: 5px 8px; border-bottom: 1px solid #e3e3e3; }
table.vocab td:first-child { font-weight: 700; color: #1f3a5f; white-space: nowrap; }
table.vocab td:last-child { font-size: 16.5px; white-space: nowrap; }
.sfp { border: 1px solid #ddd; border-radius: 8px; padding: 6px 10px; margin-bottom: 8px; }
.sfrow { display: flex; gap: 22px; align-items: center; margin-top: 10px; font-size: 15.5px; flex-wrap: wrap; }
.cl { font-size: 15px; }
.cl > div { margin-top: 10px; }
.cl .ans { font-size: 19px; }

.nametabs { display: grid; grid-template-columns: 1.15fr 1fr; gap: 14px; align-items: start; }
table.ntab { border-collapse: collapse; width: 100%; font-size: 14.9px; }
table.ntab th { background: #1f3a5f; color: #fff; padding: 4px; font-size: 14px; letter-spacing: .5px; }
table.ntab td { border: 1px solid #ccc; padding: 3px 8px; }
table.ntab td:first-child { text-align: center; font-weight: 700; width: 36px; color: #1f3a5f; }
table.ntab td:last-child { white-space: nowrap; }

.split { display: flex; justify-content: space-around; text-align: center; font-size: 16.5px; }
.split.three > div { flex: 1; }
.graphnote { display: flex; align-items: center; gap: 14px; font-size: 14.9px; background: #f5f5f5; border-radius: 8px; padding: 6px 12px; margin: 6px 0; }
.notes2 { gap: 10px; }
.notes2 .note { margin: 0; }
.steps3.inrule { background: none; margin-top: 6px; justify-content: center; gap: 24px; }

.rectrow { display: flex; gap: 16px; align-items: center; margin-top: 16px; }
.rect { position: relative; width: 150px; height: 80px; background: #e8eef6; border: 2px solid #1f3a5f; margin: 0 84px 26px 0; flex: none; }
.rectrow .step { grid-template-columns: 24px 170px 1fr; }
.rect .rw { position: absolute; bottom: -24px; left: 0; right: 0; text-align: center; font-size: 15px; }
.rect .rh { position: absolute; left: 158px; top: 34px; font-size: 15px; white-space: nowrap; }
.pa-watch .pa2 { display: grid; grid-template-columns: 190px 1fr 1fr; gap: 12px; align-items: center; }
.pa-watch .pa2 > div + div + div { border-left: 1.5px dotted #bbb; padding-left: 12px; }
.pa-watch .step { grid-template-columns: 24px 1fr; }
.pa-watch .boxed { font-size: 18px; }
.pa-watch .result { text-align: left; }
.pa-turn { display: flex; align-items: flex-end; gap: 24px; margin-top: 8px; }
.pa-turn .pa { flex: 1; font-size: 15px; color: #555; text-align: left; }
.pa-turn .pa + .pa { flex: 1.5; }
.pa-watch .pq { white-space: nowrap; }
.rect.sm { width: 120px; height: 62px; margin: 0 70px 24px 0; }
.rect.sm .rh { left: 128px; top: 24px; }

.acsteps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; background: #eef3f9; border: 2px solid #1f3a5f; border-radius: 10px; padding: 8px 10px; font-size: 14px; text-align: center; }
table.ftab { border-collapse: collapse; font-size: 15px; }
table.ftab th, table.ftab td { border: 1px solid #999; padding: 2px 10px; text-align: center; }
table.ftab th { background: #e8e8e8; }
table.ftab tr.win td { background: #fff1c4; font-weight: 700; }
.step .sn { flex: none; }
.flow { display: flex; align-items: center; gap: 6px; text-align: center; font-size: 15px; }
.flow > div:not(.arr) { flex: 1; }
.flow .arr { font-size: 24px; color: #1f3a5f; }

.methods { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; margin-bottom: 6px; }
.meth { background: #fff; border: 1.5px solid #ccc; border-radius: 8px; padding: 6px 10px 8px; }
.mh { font-weight: 700; color: #1f3a5f; font-size: 16px; margin-bottom: 2px; }
.mrow { display: flex; align-items: center; gap: 10px; }
.mlist { font-size: 15.5px; line-height: 1.75; }
.mlist .sn { display: inline-flex; width: 18px; height: 18px; font-size: 11px; vertical-align: middle; margin-right: 4px; }
.mres { text-align: center; font-size: 17px; margin-top: 2px; }

.diffh { font-weight: 600; font-size: 17px; color: #1f3a5f; text-align: center; margin-top: 12px; }
.diff { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; background: #fff7e0; border-left: 5px solid #f2a900; border-radius: 6px; padding: 6px 12px; margin: 4px 0 0; font-size: 16px; text-align: center; line-height: 1.45; }
.diff .ne { font-size: 34px; font-weight: 700; color: #c62828; }
.blu { color: #1a73e8; }

.exs { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.exbox { background: #fff; border: 1.5px solid #bbb; border-radius: 8px; padding: 6px 10px 8px; }
.exl { display: inline-block; background: #555; color: #fff; font-size: 12.5px; font-weight: 600; border-radius: 12px; padding: 1px 10px; margin-bottom: 4px; letter-spacing: .5px; text-transform: uppercase; }
.exa { text-align: center; font-weight: 700; font-size: 18px; margin-top: 6px; border-top: 1px dotted #bbb; padding-top: 4px; }
.exrow { display: flex; gap: 14px; align-items: center; justify-content: center; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; text-align: center; font-size: 15px; }
.signs > div { background: #f5f5f5; border-radius: 6px; padding: 5px; }
.quiz { display: flex; align-items: center; justify-content: center; gap: 26px; margin-top: 14px; }
.quiz img { width: 126px; height: auto; }
.bub { position: relative; background: #fff; border: 3px solid #c8102e; border-radius: 18px; padding: 12px 22px; font-size: 17px; }
.bub .bt { font-size: 32px; font-weight: 800; color: #c8102e; line-height: 1.15; }
.bub .bn { font-size: 19px; font-weight: 700; margin: 2px 0; }
.bub::before { content: ""; position: absolute; left: -11px; top: 50%; width: 16px; height: 16px; margin-top: -10px; background: #fff; border: solid #c8102e; border-width: 0 0 3px 3px; transform: rotate(45deg); }
.sumgrid + .quiz { margin-top: 8px; }
.sumgrid + .quiz img { width: 118px; }
.bub .by { font-size: 14px; color: #555; margin-top: 3px; }
.quiz.mini { gap: 18px; margin-top: 12px; }
.quiz.mini img { width: 100px; }
.quiz.mini .bub { padding: 8px 12px; font-size: 14.5px; }
`;


function html(mode) {
  const body = pages.map((p, i) => `<section class="page">${mode === 'key' ? '<div class="keybanner">ANSWER KEY</div>' : ''}${p}
    <div class="foot"><span>Foundations Alg 1 Sem 2 · Unit 7 Notes</span><span>${i + 1}</span></div></section>`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Unit 7 Notes${mode === 'key' ? ' — Answer Key' : ''}</title><style>${css}</style></head><body class="${mode}">${body}</body></html>`;
}

(async () => {
  const out = __dirname;
  const browser = await chromium.launch();
  for (const mode of ['student', 'key']) {
    const file = path.join(out, `Unit7_Notes_${mode === 'key' ? 'ANSWER_KEY' : 'Student'}.html`);
    fs.writeFileSync(file, html(mode));
    const page = await browser.newPage();
    await page.goto('file://' + file, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    // the student copy carries a "Check your answers" strip under each Your Turn; where that pushes a page
    // past the bottom, trim the blank work space in that page's problem boxes until it fits
    await page.evaluate(() => {
      for (const pg of document.querySelectorAll('.page')) {
        const boxes = [...pg.querySelectorAll('.prob, .sfp')];
        for (let k = 0; k < 60 && pg.scrollHeight > pg.clientHeight; k++)
          boxes.forEach((b) => { b.style.minHeight = Math.max(0, b.getBoundingClientRect().height - 3) + 'px'; });
      }
    });
    await page.pdf({ path: file.replace('.html', '.pdf'), format: 'Letter', printBackground: true });
    // overflow check
    const over = await page.evaluate(() => [...document.querySelectorAll('.page')].map((p, i) => [i + 1, p.scrollHeight - p.clientHeight]).filter(([, d]) => d > 0));
    if (over.length) console.log(mode, 'OVERFLOW pages:', JSON.stringify(over));
    await page.close();
  }
  await browser.close();
  console.log('done');
})();
