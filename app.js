'use strict';
// kit.js supplies $, el, t, lang, recall, remember, download, seal and start. Its Clear button loads the page again.
const MODES = ['sn', 'signal', 'noise', 'q20'], CHARTS = [['signal', 'chartSignal'], ['noise', 'chartNoise'], ['q20', 'chartQ20']];
const INK = '#13262c', DIM = '#4d626a', RULE = '#cbd6d8', TEAL = '#0b6170', AMBER = '#f2a93b', AMBER_INK = '#8a4b00', BAND = '#dde5e7', GREY = '#7d949b';
const RAMP = [[214, 236, 238], [126, 188, 196], [43, 127, 141], [9, 62, 73]];
const FONT = '13px "Segoe UI",system-ui,sans-serif', LEFT = 58, { FLAGS } = Monitor;

let reads = [], known = new Set(), problems = [], isExample = false;
let machine = '', result = null, mode = 'sn', lane = 1, picked = null; // picked: run index of the selected read
let month = ''; // the month of the report on the screen, as '2026-03'; empty when the map is shown
let status = () => '';
const setStatus = (f) => { status = f; $('status').textContent = f(); };
const number = (v, digits = 0) => (v === null || v === undefined ? '–' : v.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: digits }));
const shown = (k, v) => number(v, k === 'noise' ? 1 : 0);
const day = (s) => { const [y, m, d] = s.slice(0, 10).split('-'); return lang === 'nl' ? `${+d}-${+m}-${y}` : `${y}-${m}-${d}`; };

// ---------- files ----------

let queue = Promise.resolve(), round = 0; // one batch at a time; clearing starts a new round
const add = (files) => { const list = [...files], mine = round; if (list.length) seal(); // no connection while sample names are open
  return (queue = queue.then(() => load(list, mine)).catch(console.error)); };
async function load(files, mine) {
  if (mine !== round) return;
  files = files.filter((f) => /\.(ab1|abi|csv|fsa|hid)$/i.test(f.name));
  if (!files.length) return setStatus(() => t('noFiles'));
  if (isExample) reset();
  mine = round;
  let twice = 0, painted = 0;
  problems = [];
  for (const [i, f] of files.entries()) {
    if (performance.now() - painted > 100) { // let the page repaint now and then
      setStatus(() => t('busy', { i: i + 1, n: files.length }));
      await new Promise((r) => setTimeout(r));
      painted = performance.now();
    }
    try {
      const found = /\.csv$/i.test(f.name) ? Monitor.fromCsv(await f.text()) : [Monitor.measure(new Uint8Array(await f.arrayBuffer()), f.name)];
      if (mine !== round) return;
      for (const r of found) {
        const key = Monitor.readKey(r);
        if (known.has(key)) { twice++; continue; }
        known.add(key);
        reads.push(r);
      }
    } catch (e) {
      if (mine !== round) return;
      if (!e.code) console.error(e);
      problems.push([f.name, e.code in TEXT.en ? e.code : 'unknown']);
    }
  }
  setStatus(() => t('done', { n: number(reads.length) }) + (twice ? ' ' + t('dup', { n: twice }) : ''));
  if (!machines().has(machine)) chooseMachine([...machines()].sort((a, b) => b[1].n - a[1].n)[0]?.[0] || '');
  update(true);
}
function reset() {
  round++;
  reads = []; known = new Set(); problems = []; isExample = false; machine = ''; result = null; picked = null; month = '';
  setStatus(() => '');
}
function machines() {
  const m = new Map();
  for (const r of reads) { const k = Monitor.machineKey(r), e = m.get(k) || { name: r.machine, model: r.model, n: 0 }; e.n++; m.set(k, e); }
  return m;
}
function chooseMachine(key) {
  machine = key;
  $('from').value = (!isExample && recall('from.' + key)) || '';
  picked = null;
}

async function filesInHandle(h) {
  if (h.kind === 'file') return [await h.getFile()];
  const all = [];
  for await (const child of h.values()) all.push(...await filesInHandle(child));
  return all;
}
async function filesInEntry(e) {
  if (e.isFile) return [await new Promise((ok, no) => e.file(ok, no))];
  const reader = e.createReader(), all = [];
  for (;;) {
    const part = await new Promise((ok, no) => reader.readEntries(ok, no)); // gives at most 100 at a time
    if (!part.length) return all;
    for (const child of part) all.push(...await filesInEntry(child));
  }
}
async function dropped(data) {
  // Read everything now: the drop is empty after the first await. Chrome and Edge refuse entries on a page
  // opened from disk, so handles go first; Firefox and Safari only have entries.
  const plain = [...data.files], items = [...data.items].filter((i) => i.kind === 'file'), entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return plain.length && add(plain);
  const handles = items.map((i) => i.getAsFileSystemHandle?.());
  const found = await Promise.all(handles).then((all) => Promise.all(all.map(filesInHandle))).catch(() => Promise.all(entries.map(filesInEntry)));
  return add(found.flat());
}

function saveCsv() {
  const list = [...reads].sort((a, b) => a.machine.localeCompare(b.machine) || a.start.localeCompare(b.start) || a.lane - b.lane);
  download('run_monitor.csv', '\ufeff' + Monitor.toCsv(list, lang === 'nl'));
}

// ---------- verdict and tables ----------

const ownReads = () => reads.filter((r) => Monitor.machineKey(r) === machine);
const options = () => ({ limit: Number($('limit').value) > 0 ? Number($('limit').value) : Monitor.LIMIT, from: $('from').value, skip: $('skip').value });
function update(jump = false) {
  result = reads.length ? Monitor.judge(ownReads(), options()) : null;
  if (result) {
    const worst = result.caps.filter((c) => FLAGS.includes(c.state)).sort((a, b) => FLAGS.indexOf(a.state) - FLAGS.indexOf(b.state))[0];
    if (jump || !result.caps[lane - 1]?.n) { lane = (worst || result.caps.find((c) => c.n))?.lane || 1; picked = null; }
    if (picked !== null && !result.runs[picked]?.reads.has(lane)) picked = null;
  }
  render();
}
const why = (c) => (c.state === 'fail' ? t(c.why.n === c.why.of ? 'whyFailRow' : 'whyFail', c.why) : t({ falling: 'whyFalling', weak: 'whyWeak', noisy: 'whyNoisy' }[c.state], c.why));
const wholeTrend = (j) => [['falling', 'allFalling'], ['rising', 'allRising']].filter(([k]) => j[k]).map(([k, text]) => t(text, { n: j[k].n, pct: Math.round(100 * j[k].change) }));
const stateText = (c) => t(c.state === 'none' ? 'no' : c.state);

function render() {
  document.querySelectorAll('[data-ta]').forEach((e) => e.setAttribute('aria-label', t(e.dataset.ta)));
  $('status').textContent = status();
  $('how').replaceChildren(...TEXT[lang].how.map((s) => el('li', { textContent: s })));
  $('sources').replaceChildren(...SOURCES.map(([name, href]) => el('li', {}, el('a', { href, textContent: name, target: '_blank', rel: 'noreferrer' }))));
  $('problems').hidden = !problems.length;
  $('problems').firstChild.textContent = t('problems', { n: problems.length });
  $('problems').lastChild.replaceChildren(...problems.slice(0, 200).map(([name, code]) => el('li', { textContent: `${name}: ${t(code)}` })));
  const some = reads.length > 0;
  $('start').hidden = some; $('work').hidden = $('settings').hidden = $('keep').hidden = $('clear').hidden = !some;
  if (!some) return;

  const all = machines(), info = all.get(machine);
  $('pick').hidden = all.size < 2;
  $('machine').replaceChildren(...[...all].sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([k, m]) => el('option', { value: k, textContent: `${m.name} (${m.n})`, selected: k === machine })));
  $('note').hidden = !isExample;
  $('keep').hidden = isExample;
  $('name').textContent = info.name + (info.model && !info.name.includes(info.model) ? ` (${info.model})` : '');
  const { runs, caps } = result, empty = !runs.length;
  $('verdict').hidden = $('plots').hidden = empty || !!month;
  $('overview').hidden = !!month && !empty;
  $('report').hidden = empty || !month;
  $('openReport').hidden = empty || !!month;
  $('overview').textContent = (empty ? t('none') : t('overview', { caps: result.count, runs: runs.length, from: day(runs[0].start), to: day(runs.at(-1).start) }) + '.') + (result.skipped ? ` ${t('skipped', { n: result.skipped })}.` : '');
  if (empty) return;
  if (month) return renderReport();

  const flagged = caps.filter((c) => FLAGS.includes(c.state));
  $('verdictTitle').textContent = flagged.length === 1 ? t('flagged1') : flagged.length ? t('flagged', { n: flagged.length }) : t(caps.some((c) => c.state === 'ok') ? 'allFine' : 'tooFew');
  $('flags').replaceChildren(...flagged.map((c) => {
    const b = el('button', { type: 'button', onclick: () => choose(c.lane, null) }, el('b', { textContent: `${t('cap', { n: c.lane })}: ${stateText(c).toLowerCase()}` }), el('span', { textContent: why(c) }));
    b.dataset.lane = c.lane;
    return b;
  }));
  $('advice').hidden = !flagged.length;
  const lines = wholeTrend(result);
  if (result.failedRuns) lines.push(result.failedRuns === 1 ? t('failedRuns1') : t('failedRuns', { n: result.failedRuns }));
  $('whole').replaceChildren(...lines.map((s) => el('li', { textContent: s })));
  $('whole').hidden = !lines.length;

  $('modes').replaceChildren(...MODES.map((m) => { const b = el('button', { type: 'button', textContent: t(m), onclick: () => { mode = m; render(); } }); b.setAttribute('aria-pressed', m === mode); return b; }));
  $('mapKey').replaceChildren(...mapKey());
  const table = $('capRows');
  table.replaceChildren(grid([t('capHead'), t('verdict'), t('reads'), t('fails'), t('rel'), t('sn'), t('signal'), t('noise'), t('q20')], caps.filter((c) => c.n).map((c) => {
    const tr = [el('button', { type: 'button', textContent: c.lane, onclick: () => choose(c.lane, null) }), stateText(c), c.n, c.fails, c.rel === null ? '–' : `${number(100 * c.rel)}%`, ...MODES.map((k) => shown(k, c[k]))];
    tr.flag = FLAGS.includes(c.state); tr.lane = c.lane;
    return tr;
  }), 2));
  renderChosen();
}

const swatch = (style, text) => el('span', {}, el('i', { style }), text);
const mapKey = () => [el('span', {}, t('low'), el('i', { style: `width:90px;height:12px;background:linear-gradient(90deg,${RAMP.map((c) => `rgb(${c})`)})` }), t('high')),
  swatch(`background:${AMBER}`, t('keyFail')), swatch(`background:repeating-linear-gradient(135deg,#fff 0 3px,${GREY} 3px 4px);border:1px solid ${GREY}`, t('keyUnknown')),
  el('span', {}, el('b', { textContent: '▼', style: `color:${AMBER_INK}` }), t('keyRun')), el('span', {}, el('b', { textContent: '▶', style: `color:${AMBER_INK}` }), t('keyFlag'))];

/** Table with numbers right-aligned from column `from` on. */
function grid(head, rows, from) {
  const cell = (tag) => (v, i) => { const e = el(tag, { className: i >= from ? 'n' : '' }); e.append(v); return e; };
  return el('table', {}, el('thead', {}, el('tr', {}, ...head.map(cell('th')))), el('tbody', {}, ...rows.map((r) => { const tr = el('tr', { className: r.flag ? 'flag' : '' }, ...[...r].map(cell('td'))); if (r.lane) tr.dataset.lane = r.lane; return tr; })));
}

function choose(l, at) { lane = l; picked = at; renderChosen(); }
/** What depends on the chosen capillary and read. */
function renderChosen() {
  const { caps, runs } = result, cap = caps[lane - 1];
  document.querySelectorAll('#flags button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.lane === lane));
  document.querySelectorAll('#capRows tr[data-lane]').forEach((r) => r.classList.toggle('on', +r.dataset.lane === lane));
  $('chartTitle').textContent = `${t('cap', { n: lane })}: ${stateText(cap).toLowerCase()}`;
  $('lineKey').replaceChildren(el('span', {}, el('i', { style: `height:3px;width:20px;background:${TEAL}` }), t('lineOwn', { n: lane })), el('span', {}, el('i', { style: `height:2px;width:20px;background:${GREY}` }), t('lineMid')),
    el('span', {}, el('i', { style: `background:${BAND}` }), t('lineBand')), el('span', {}, el('i', { style: `background:${AMBER};border-radius:50%;width:10px;height:10px` }), t('keyFail')));
  if ($('chartList').children.length !== CHARTS.length) {
    $('chartList').replaceChildren(...CHARTS.map(([k]) => { const c = el('canvas', { id: 'chart-' + k }); c.setAttribute('role', 'img'); listen(c); return el('div', {}, el('h3'), el('div', { className: 'scroll' }, c)); }));
    link();
  }
  CHARTS.forEach(([k, title], i) => { const box = $('chartList').children[i]; box.firstChild.textContent = t(title); box.querySelector('canvas').setAttribute('aria-label', t('chartLabel', { what: t(title), n: lane })); });
  $('readTitle').textContent = t('readTable', { n: lane });
  $('readRows').replaceChildren(grid([t('start'), t('run'), t('well'), t('sample'), t('sn'), t('signal'), t('noise'), t('q20'), ''], [...cap.points].reverse().map((p) => {
    const r = p.read;
    return [`${day(r.start)} ${r.start.slice(11, 16)}`, r.run, r.well, r.sample, ...MODES.map((k) => shown(k, r[k])), p.failed ? t('readFailed') : ''];
  }), 4));
  const p = picked === null ? null : point(lane, picked);
  if (!p) $('read').replaceChildren(el('p', { className: 'dim', textContent: t('pick') }));
  else {
    const r = p.read;
    $('read').replaceChildren(el('p', { textContent: describe(p).replace(/\n/g, '. ') + `. ${t('file')}: ${r.file}` }),
      grid([t('base'), ...Monitor.BASES], [[t('signal'), ...r.signals.map((v) => number(v))], [t('noise'), ...(r.noises || [null, null, null, null]).map((v) => number(v, 1))]], 1));
  }
  draw();
}
const point = (l, at) => result.caps[l - 1]?.points.find((p) => p.at === at) || null;
function describe(p) {
  const r = p.read, rel = p.signal === undefined ? '' : ` (${t('tipRest', { pct: number(100 * 2 ** p.signal) })})`;
  return [`${t('cap', { n: r.lane })}, ${day(r.start)} ${r.start.slice(11, 16)}${p.failed ? `, ${t('readFailed')}` : ''}`, [r.well && `${t('well')} ${r.well}`, r.sample].filter(Boolean).join(', '),
    `${t('signal')} ${shown('signal', r.signal)}${rel}`, `${t('noise')} ${shown('noise', r.noise)}`, `${t('sn')} ${shown('sn', r.sn)}`, `${t('q20')} ${shown('q20', r.q20)}`].filter(Boolean).join('\n');
}

// ---------- drawing: every canvas has the same columns, one per run ----------

let step = 20;
function surface(cv, h, n = result.runs.length, sharp = 1) {
  const room = Math.max(240, cv.parentElement.clientWidth) - LEFT - 14;
  step = Math.min(34, Math.max(7, room / n));
  const w = Math.ceil(LEFT + n * step + 14), dpr = Math.min(Math.max(devicePixelRatio || 1, sharp), 16000 / w);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.font = FONT; ctx.textBaseline = 'middle';
  return { ctx, w };
}
const TOP = 16;
const rowHeight = (count = result.count) => Math.min(26, Math.max(6, Math.floor(420 / count)));
const shade = (f) => { const x = Math.min(1, Math.max(0, f)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)); return `rgb(${RAMP[i].map((v, c) => Math.round(v + (RAMP[i + 1][c] - v) * (x - i)))})`; };

function draw() {
  if (!result?.runs.length) return;
  if (month) return drawReport();
  drawHeat($('heat'), result, mode);
  drawChoice();
  for (const [k] of CHARTS) drawChart($('chart-' + k), k);
}

function dates(ctx, y, runs = result.runs) { // the date of a run, wherever there is room for it
  ctx.fillStyle = DIM; ctx.textAlign = 'left';
  let free = 0, last = '';
  runs.forEach((run, i) => {
    const x = LEFT + i * step, s = day(run.start), w = ctx.measureText(s).width;
    if (s === last || x < free || (x + w > LEFT + runs.length * step + 14 && i)) return;
    ctx.fillRect(x + step / 2 - 0.5, y - 12, 1, 4);
    ctx.fillText(s, x, y);
    free = x + w + 14; last = s;
  });
}

function drawHeat(cv, { runs, caps, count }, mode, sharp) {
  const rh = rowHeight(count), bottom = TOP + count * rh, { ctx } = surface(cv, bottom + 26, runs.length, sharp);
  const values = caps.flatMap((c) => c.points.filter((p) => !p.failed && p.read[mode] > 0).map((p) => Math.log(p.read[mode]))).sort((a, b) => a - b);
  const lo = values[Math.floor(values.length * 0.02)] ?? 0, hi = Math.max(values[Math.floor(values.length * 0.98)] ?? 1, lo + 0.7); // small differences stay small
  const gap = rh > 10 ? 2 : 1, every = rh >= 14 ? 1 : count > 48 ? 8 : 4;
  caps.forEach((c, i) => {
    const y = TOP + i * rh, flag = FLAGS.includes(c.state);
    ctx.textAlign = 'right';
    if (flag) { ctx.fillStyle = AMBER_INK; ctx.beginPath(); const m = y + rh / 2, s = Math.min(5, rh / 2); ctx.moveTo(8, m - s); ctx.lineTo(8 + 1.6 * s, m); ctx.lineTo(8, m + s); ctx.fill(); }
    const near = caps.some((o) => o !== c && FLAGS.includes(o.state) && Math.abs(o.lane - c.lane) * rh < 14);
    if (flag || every === 1 || (!near && (c.lane === 1 || c.lane % every === 0))) { ctx.fillStyle = flag ? AMBER_INK : DIM; ctx.font = flag ? '600 ' + FONT : FONT; ctx.fillText(c.lane, LEFT - 10, y + rh / 2 + 0.5); ctx.font = FONT; }
    for (const p of c.points) {
      const x = LEFT + p.at * step, w = step - (step > 10 ? 2 : 1), h = rh - gap, v = p.read[mode];
      ctx.fillStyle = p.failed ? AMBER : v === null ? '#fff' : v <= 0 ? shade(0) : shade((Math.log(v) - lo) / (hi - lo));
      ctx.fillRect(x, y, w, h);
      if (v === null && !p.failed) { ctx.strokeStyle = GREY; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w, y); ctx.stroke(); }
    }
  });
  runs.forEach((run, i) => { if (!run.failed) return; const x = LEFT + i * step + step / 2, s = Math.min(5, step / 2); ctx.fillStyle = AMBER_INK; ctx.beginPath(); ctx.moveTo(x - s, 3); ctx.lineTo(x + s, 3); ctx.lineTo(x, 3 + 1.6 * s); ctx.fill(); });
  dates(ctx, bottom + 14, runs);
}
function drawChoice() { // outline of the chosen capillary and read
  const ctx = $('heat').getContext('2d'), rh = rowHeight(), gap = rh > 10 ? 2 : 1, { runs } = result;
  ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.strokeRect(LEFT - 3, TOP + (lane - 1) * rh - 2, runs.length * step + 4, rh - gap + 4);
  if (picked !== null) { ctx.lineWidth = 3; ctx.strokeRect(LEFT + picked * step - 1, TOP + (lane - 1) * rh - 1, step, rh - gap + 2); }
}

function drawChart(cv, k) {
  const H = 170, top = 10, bottom = H - 26, { ctx } = surface(cv, H), { runs, caps } = result, end = LEFT + runs.length * step;
  const own = caps[lane - 1].points.filter((p) => p.read[k] !== null), x = (i) => LEFT + i * step + step / 2;
  const spread = runs.map((run) => {
    const v = [...run.reads.values()].map((r) => r[k]).filter((n) => n !== null).sort((a, b) => a - b), q = (f) => { const at = f * (v.length - 1), i = Math.floor(at); return v[i] + ((v[i + 1] ?? v[i]) - v[i]) * (at - i); };
    return v.length > 2 ? [q(0.25), q(0.5), q(0.75)] : null;
  });
  const all = [...own.map((p) => p.read[k]), ...spread.filter(Boolean).flat()];
  if (!all.length) { ctx.fillStyle = DIM; ctx.fillText(t('keyUnknown'), LEFT, H / 2); return; }
  // Signal spans a few powers of ten; noise and bases do not.
  const log = k === 'signal', f = log ? (v) => Math.log10(Math.max(v, 1)) : (v) => v;
  let ticks;
  if (log) {
    ticks = [1, 10, 100, 1000, 10000, 100000].filter((v, i, a) => (a[i + 1] ?? Infinity) > Math.min(...all) && (a[i - 1] ?? 0) < Math.max(...all));
  } else {
    const max = Math.max(...all, 1), raw = max / 3, ten = 10 ** Math.floor(Math.log10(raw)), size = [1, 2, 5, 10].find((m) => m * ten >= raw) * ten;
    ticks = Array.from({ length: Math.ceil(max / size) + 1 }, (_, i) => i * size);
  }
  const lo = f(ticks[0]), hi = Math.max(f(ticks.at(-1)), lo + 1e-9), y = (v) => bottom - ((f(v) - lo) / (hi - lo)) * (bottom - top);
  ctx.textAlign = 'right';
  for (const v of ticks) { ctx.fillStyle = '#e4eaeb'; ctx.fillRect(LEFT, Math.round(y(v)), end - LEFT, 1); ctx.fillStyle = DIM; ctx.fillText(number(v, 1), LEFT - 8, y(v)); }
  if (picked !== null) { ctx.fillStyle = '#c5e2e6'; ctx.fillRect(LEFT + picked * step, top, step, bottom - top); }
  ctx.fillStyle = BAND;
  spread.forEach((s, i) => { if (s) ctx.fillRect(LEFT + i * step, y(s[2]), step, Math.max(1, y(s[0]) - y(s[2]))); });
  const line = (points, colour, width) => {
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach(([i, v], n) => (n ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
    ctx.stroke();
  };
  line(spread.map((s, i) => s && [i, s[1]]).filter(Boolean), GREY, 1.5);
  line(own.map((p) => [p.at, p.read[k]]), TEAL, 2);
  const size = Math.min(4, Math.max(2.5, step / 3));
  for (const p of own) {
    ctx.beginPath(); ctx.arc(x(p.at), y(p.read[k]), p.failed ? size + 1 : size, 0, 7);
    ctx.fillStyle = p.failed ? AMBER : TEAL; ctx.fill();
    if (p.failed) { ctx.strokeStyle = AMBER_INK; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  dates(ctx, bottom + 15);
}

// ---------- monthly report ----------

const monthName = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const percent = (a, b) => (b ? `${number((100 * a) / b)}%` : '–');
const count = (one, many, n) => (n === 1 ? t(one) : t(many, { n }));
let report = null; // what is on the screen, see Monitor.monthReport

function openReport() { // starts with the newest month that is over
  const list = Monitor.months(result).map((m) => m.month);
  month = list.findLast((m) => m < thisMonth()) || list.at(-1);
  render();
  $('work').parentElement.scrollTop = 0;
  $('month').focus();
}
function renderReport() {
  const list = Monitor.months(result).map((m) => m.month);
  if (!list.includes(month)) month = list.at(-1); // the settings can leave out a month
  $('month').replaceChildren(...[...list].reverse().map((m) => el('option', { value: m, textContent: monthName(m), selected: m === month })));
  report = Monitor.monthReport(ownReads(), month, options());
  const { total, previous, flagged, gone, runs, history } = report, news = flagged.filter((c) => c.isNew).length;
  $('reportTitle').textContent = t('reportTitle', { month: monthName(month) });
  $('reportPeriod').textContent = t('reportPeriod', { from: day(runs[0].start), to: day(runs.at(-1).start) }) + (month >= thisMonth() ? ` ${t('reportOpen')}` : '');
  $('reportVerdict').textContent = (flagged.length ? count('flagged1', 'flagged', flagged.length) + (!news ? '' : news < flagged.length ? t('reportNew', { n: news }) : t(news === 1 ? 'reportNew1' : 'reportNewAll')) + '.' : t(report.judged ? 'allFine' : 'tooFew'));
  $('reportFlags').replaceChildren(...(flagged.length ? [grid([t('capHead'), t('verdict'), t('reportWhy'), ...(previous ? [t('reportSince')] : []), t('reportFails')], flagged.map((c) => {
    const row = [String(c.lane), stateText(c), why(c), ...(previous ? [t(c.isNew ? 'isNew' : 'isKnown')] : []), t('reportOf', { n: c.points.filter((p) => p.failed).length, of: c.points.length })];
    row.flag = true;
    return row;
  }), 9)] : []));
  const lines = [...(gone.length ? [t('reportGone', { list: gone.join(', ') })] : []), ...wholeTrend(report)];
  $('reportLines').replaceChildren(...lines.map((s) => el('li', { textContent: s })));
  $('reportLines').hidden = !lines.length;
  $('reportAdvice').hidden = !flagged.length;

  const change = (k) => {
    if (!previous || total[k] === null || !previous[k]) return '–';
    const p = Math.round(100 * (total[k] / previous[k] - 1));
    return `${p > 0 ? '+' : p < 0 ? '−' : ''}${number(Math.abs(p))}%`;
  };
  const fails = (m) => (m.failed === null ? '–' : `${number(m.failed)} (${percent(m.failed, m.reads)})`);
  $('reportTotals').replaceChildren(grid(['', monthName(month), ...(previous ? [monthName(previous.month), t('reportChange')] : [])], [
    [t('reportRuns'), number(total.runs), ...(previous ? [number(previous.runs), ''] : [])],
    [t('reportFailedRuns'), number(total.failedRuns), ...(previous ? [number(previous.failedRuns), ''] : [])],
    [t('reads'), number(total.reads), ...(previous ? [number(previous.reads), ''] : [])],
    [t('reportFailedReads'), fails(total), ...(previous ? [fails(previous), ''] : [])],
    ...MODES.map((k) => [t(k), shown(k, total[k]), ...(previous ? [shown(k, previous[k]), change(k)] : [])]),
  ], 1));
  const bad = runs.filter((r) => r.failed);
  $('reportBad').replaceChildren(...bad.map((r) => el('li', { textContent: `${day(r.start)} ${r.start.slice(11, 16)}${r.name ? `, ${r.name}` : ''}` })));
  $('reportBadBox').hidden = !bad.length;
  $('reportKey').replaceChildren(...mapKey());
  $('reportHistoryBox').hidden = history.length < 3; // two months are already side by side
  $('reportHistory').replaceChildren(grid([t('reportMonth'), t('reportRuns'), t('reads'), t('reportFailedReads'), ...MODES.map((k) => t(k))],
    history.map((m) => [monthName(m.month), number(m.runs), number(m.reads), fails(m), ...MODES.map((k) => shown(k, m[k]))]), 1));
  const { limit, from, skip } = options();
  $('reportBasis').textContent = [t('reportBasis', { limit: number(limit, 1) }), from && t('reportFrom', { date: day(from) }), skip.trim() && t('reportSkip', { words: skip.trim() }), t('reportMade', { v: TOOL.version })].filter(Boolean).join(' ');
  draw();
}
const drawReport = () => drawHeat($('reportHeat'), report, 'sn', 2); // sharp enough to print
$('openReport').onclick = openReport;
$('month').onchange = () => { month = $('month').value; render(); };
$('closeReport').onclick = () => { month = ''; render(); $('openReport').focus(); };
$('print').onclick = () => print();
// The browser suggests the title of the page as the name of the PDF.
addEventListener('beforeprint', () => { if (reads.length && month) document.title = `${t('reportFile')} ${month} ${$('name').textContent}`; });
addEventListener('afterprint', () => { document.title = t('app'); });

// ---------- pointer, keyboard, controls ----------

function under(e) { // the run and, on the map, the capillary below the pointer
  const at = Math.floor((e.offsetX - LEFT) / step), l = e.currentTarget.id === 'heat' ? Math.floor((e.offsetY - TOP) / rowHeight()) + 1 : lane;
  return at >= 0 && at < result.runs.length && l >= 1 && l <= result.count ? point(l, at) : null;
}
function listen(cv) {
  cv.addEventListener('pointermove', (e) => {
    const p = under(e), tip = $('tip');
    tip.hidden = !p;
    if (!p) return;
    tip.textContent = describe(p);
    tip.style.left = Math.max(4, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = (e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 12 : e.clientY + 18) + 'px';
  });
  cv.addEventListener('pointerleave', () => { $('tip').hidden = true; });
  cv.addEventListener('click', (e) => { const p = under(e); if (p) choose(p.read.lane, p.at); });
}
listen($('heat'));
$('heat').addEventListener('keydown', (e) => {
  const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (!move) return;
  e.preventDefault();
  if (picked === null) { const last = result.caps[lane - 1].points.at(-1); return last && show(lane, last.at); }
  let l = lane, at = picked;
  do { l += move[0]; at += move[1]; } while (l >= 1 && l <= result.count && at >= 0 && at < result.runs.length && !point(l, at)); // skip empty places
  if (point(l, at)) show(l, at);
});
function show(l, at) {
  choose(l, at);
  const box = $('heat').parentElement, x = LEFT + at * step;
  if (x < box.scrollLeft + LEFT || x + step > box.scrollLeft + box.clientWidth) box.scrollLeft = x - box.clientWidth / 2;
}
function link() { // the map and the charts scroll sideways together
  const boxes = [$('heat').parentElement, ...document.querySelectorAll('#chartList .scroll')];
  for (const b of boxes) b.onscroll = () => boxes.forEach((o) => { if (o !== b && o.scrollLeft !== b.scrollLeft) o.scrollLeft = b.scrollLeft; });
}

$('skip').value = recall('skip') ?? 'blank, blanco, leeg, empty, ntc';
$('limit').value = recall('limit') || Monitor.LIMIT;
for (const id of ['files', 'folder']) $(id).onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; add(files); };
$('machine').onchange = (e) => { chooseMachine(e.target.value); update(true); };
$('from').onchange = () => { if (!isExample) remember('from.' + machine, $('from').value); update(); };
$('skip').onchange = () => { remember('skip', $('skip').value); update(); };
$('limit').onchange = () => { if (!($('limit').value > 0)) $('limit').value = Monitor.LIMIT; remember('limit', $('limit').value); update(); };
$('save').onclick = saveCsv;
$('example').onclick = () => { reset(); reads = exampleReads(); isExample = true; chooseMachine(Monitor.machineKey(reads[0])); update(true); };
addEventListener('resize', draw);
addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) $('hint').hidden = false; });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('hint').hidden = true; });
addEventListener('drop', (e) => { e.preventDefault(); $('hint').hidden = true; dropped(e.dataTransfer).catch(() => setStatus(() => t('noFolder'))); });
start();
