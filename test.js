const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
const M = require('./monitor.js');
for (const f of ['kit-text', 'kit', 'example', 'text']) require(`./${f}.js`);
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');

// ---------- helpers: a small .ab1 file and simulated reads ----------

const short = (...v) => ({ type: 4, data: Buffer.concat(v.map((n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; })) });
const float = (...v) => ({ type: 7, data: Buffer.concat(v.map((n) => { const b = Buffer.alloc(4); b.writeFloatBE(n); return b; })) });
const pascal = (s) => ({ type: 18, data: Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]) });
const text = (s) => ({ type: 19, data: Buffer.from(s + '\0', 'latin1') });
const bytes = (type, ...v) => ({ type, data: Buffer.from(v) });
const standard = () => ({ 'S/N%1': short(400, 100, 200, 300), NOIS1: float(8, 4, 5, 6), FWO_1: bytes(2, ...Buffer.from('GATC')), LANE1: short(3), NLNE1: short(4), MCHN1: pascal('Unit-1'),
  RunN1: text('Run_7'), RUND1: bytes(10, 7, 234, 3, 9), RUNT1: bytes(11, 14, 5, 0, 0), TUBE1: pascal('C1'), SMPL1: pascal('A=1; "x"'), PCON2: bytes(2, 5, 20, 40, 62, 255) });
function abif(tags) {
  const list = Object.entries(tags), dir = Buffer.alloc(28 * list.length), head = Buffer.alloc(128), body = [];
  let at = 128;
  list.forEach(([key, { type, data }], i) => {
    const o = 28 * i;
    dir.write(key.slice(0, 4), o, 'latin1'); dir.writeInt32BE(Number(key.slice(4)), o + 4); dir.writeInt16BE(type, o + 8); dir.writeInt32BE(data.length, o + 16);
    if (data.length <= 4) data.copy(dir, o + 20); else { dir.writeInt32BE(at, o + 20); body.push(data); at += data.length; }
  });
  head.write('ABIF'); head.writeInt32BE(list.length, 18); head.writeInt32BE(at, 26);
  return new Uint8Array(Buffer.concat([head, ...body, dir]));
}
function instrument(caps, runs, change = () => ({})) {
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, reads = [];
  for (let run = 0; run < runs; run++) for (let lane = 1; lane <= caps; lane++) {
    const o = { signal: 1000 * 2 ** (random() - 0.5), noise: 8 * (0.95 + 0.1 * random()), q20: 600, ...change(lane, run) };
    reads.push(M.complete({ machine: 'x', model: '', run: 'r' + run, start: `2026-01-${String(run + 1).padStart(2, '0')} 10:00:00`, collected: '', lane, lanes: caps, well: 'A' + lane, sample: 's', file: 'f', signals: Array(4).fill(o.signal), noises: o.noise && Array(4).fill(o.noise), q20: o.q20 }));
  }
  return reads;
}
const dead = { signal: 40, q20: 0 }, states = (r) => M.judge(r).caps.map((c) => c.state).join(' ');

// ---------- reading ----------

test('reads capillary, run and values, with the dyes put in base order', () => {
  const r = M.measure(abif(standard()), 'a.ab1');
  assert.deepEqual([r.machine, r.run, r.start, r.lane, r.lanes, r.well], ['Unit-1', 'Run_7', '2026-03-09 14:05:00', 3, 4, 'C1']);
  assert.deepEqual(r.signals, [100, 300, 400, 200]); // file order is G A T C
  assert.deepEqual(r.noises, [4, 6, 8, 5]);
  assert.equal(r.signal, 250);
  assert.equal(r.sn, (25 + 50 + 50 + 40) / 4);
  assert.equal(r.q20, 3); // 255 means no value
});
test('older basecallers: no noise and only zero quality means unknown, not bad', () => {
  const { NOIS1, ...tags } = standard();
  const r = M.measure(abif({ ...tags, PCON2: bytes(2, 0, 0, 0, 0, 0) }), 'a.ab1');
  assert.deepEqual([r.noise, r.sn, r.q20], [null, null, null]);
  assert.equal(M.measure(abif({ ...standard(), PCON2: bytes(2, 0, 0, 0, 0, 0) }), 'a.ab1').q20, 0);
});
test('unusable files give a code', () => {
  const without = (k) => { const tags = { ...standard(), PBAS2: bytes(2, 65) }; delete tags[k]; return abif(tags); };
  const code = (u8) => { try { M.measure(u8, ''); } catch (e) { return e.code; } };
  assert.equal(code(new Uint8Array(200)), 'notabif');
  assert.equal(code(abif(standard()).subarray(0, 300)), 'truncated');
  assert.equal(code(without('S/N%1')), 'nosignal');
  assert.equal(code(abif({ LANE1: short(1) })), 'nobases');
  assert.equal(code(without('LANE1')), 'norun');
  assert.equal(code(without('RUND1')), 'norun');
});

// ---------- runs ----------

test('several injections under one run name are kept apart', () => {
  const base = instrument(4, 1), three = [1, 2, 3].flatMap((c) => base.map((r) => ({ ...r, well: 'ABCD'[r.lane - 1] + c })));
  assert.equal(M.judge(three).runs.length, 3);
  const timed = [2, 1].flatMap((c) => base.map((r) => ({ ...r, collected: `2026-01-01 1${c}:00:00` })));
  assert.deepEqual(M.judge(timed).runs.map((r) => r.reads.get(1).collected.slice(11, 13)), ['11', '12']);
});
test('skips samples by whole word, and runs before the date', () => {
  const reads = instrument(4, 3);
  reads[0].sample = 'Leeg_1'; reads[1].sample = 'NTC'; reads[2].sample = 'blankenberg';
  const j = M.judge(reads, { skip: 'leeg, ntc, blank' });
  assert.equal(j.skipped, 2);
  assert.equal(M.judge(reads, { from: '2026-01-02' }).runs.length, 2);
});

// ---------- verdicts ----------

test('a normal instrument raises nothing', () => assert.equal(states(instrument(4, 20)), 'ok ok ok ok'));
test('few runs give no verdict', () => assert.equal(states(instrument(4, 4)), 'few few few few'));
test('a blocked capillary fails', () => {
  const j = M.judge(instrument(4, 20, (l, r) => (l === 2 && r > 15 ? dead : {})));
  assert.deepEqual(j.caps[1].why, { n: 4, of: 4 });
  assert.equal(j.caps.map((c) => c.state).join(' '), 'ok fail ok ok');
});
test('two failures are not enough, and neither is a low signal with a readable sequence', () => {
  assert.equal(states(instrument(4, 20, (l, r) => (l === 2 && r > 17 ? dead : {}))), 'ok ok ok ok');
  assert.equal(M.judge(instrument(4, 5, () => ({ signal: 80 }))).caps[0].fails, 0);
});
test('runs that fail as a whole do not count against a capillary', () => {
  const j = M.judge(instrument(4, 20, (l, r) => (r > 14 ? dead : {})));
  assert.equal(j.failedRuns, 5);
  assert.equal(j.caps.map((c) => c.state).join(' '), 'ok ok ok ok');
});
test('weak, falling and noisy capillaries', () => {
  assert.equal(states(instrument(4, 9, (l) => (l === 1 ? { signal: 250 } : {}))), 'weak ok ok ok');
  assert.equal(states(instrument(8, 24, (l, r) => (l === 3 ? { signal: 1500 * 2 ** (-r / 14) } : {}))).split(' ')[2], 'falling');
  assert.equal(states(instrument(4, 9, (l) => (l === 4 ? { noise: 16 } : {}))), 'ok ok ok noisy');
});
test('an ageing instrument is reported as a whole, not per capillary', () => {
  const j = M.judge(instrument(4, 24, (l, r) => ({ signal: 1500 * 2 ** (-r / 10) * (1 + l / 50) })));
  assert.ok(j.falling.change < 0.5);
  assert.equal(j.caps.map((c) => c.state).join(' '), 'ok ok ok ok');
});
test('one capillary, or no noise values, does not break anything', () => {
  assert.equal(states(instrument(1, 12)), 'few');
  assert.equal(states(instrument(4, 12, () => ({ noise: null, q20: null }))), 'ok ok ok ok');
  assert.equal(M.judge([]).count, 0);
});
test('Mann-Kendall and Theil-Sen on a straight line', () => {
  const { z, change } = M.trend([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(change, 9);
  assert.ok(Math.abs(z - 44 / Math.sqrt(125)) < 1e-9);
});

// ---------- report per month ----------

const inMonths = (reads, perMonth) => reads.map((r) => { const run = +r.run.slice(1), at = new Date(Date.UTC(2025, 10 + Math.floor(run / perMonth), 1 + (run % perMonth))); return { ...r, start: at.toISOString().slice(0, 10) + ' 10:00:00' }; });
test('a month is judged with what was known at its end', () => {
  const reads = inMonths(instrument(4, 24, (l, r) => (l === 2 && r > 11 && r < 16 ? dead : {})), 8); // 8 runs in November, December and January
  const at = (m) => M.monthReport(reads, m);
  assert.deepEqual([at('2025-11').previous, at('2025-11').flagged, at('2025-11').gone], [null, [], []]);
  const december = at('2025-12');
  assert.deepEqual(december.flagged.map((c) => [c.lane, c.state, c.isNew, c.points.length]), [[2, 'fail', true, 8]]);
  assert.deepEqual([december.total.runs, december.total.reads, december.total.failed, december.previous.month, december.runs.length], [8, 32, 4, '2025-11', 8]);
  const january = at('2026-01');
  assert.deepEqual([january.flagged, january.gone], [[], [2]]);
  assert.deepEqual(january.history.map((m) => m.month), ['2025-11', '2025-12', '2026-01']);
  assert.equal(at('2026-02'), null);
});
test('a capillary that stood out before is not called new, and settings count in the report', () => {
  const reads = inMonths(instrument(4, 16, (l) => (l === 3 ? { signal: 250 } : {})), 8);
  assert.deepEqual(M.monthReport(reads, '2025-12').flagged.map((c) => [c.lane, c.isNew]), [[3, false]]);
  const later = M.monthReport(reads, '2025-12', { from: '2025-12-01' });
  assert.deepEqual([later.previous, later.flagged[0].isNew], [null, null]);
});
test('medians of a month leave out failed reads, and missing values stay unknown', () => {
  const reads = inMonths(instrument(4, 6, (l) => (l === 1 ? dead : { signal: 1000 })), 8);
  assert.deepEqual([M.monthReport(reads, '2025-11').total.signal, M.monthReport(reads, '2025-11').total.failed], [1000, 6]);
  const old = M.monthReport(inMonths(instrument(4, 6, () => ({ noise: null, q20: null })), 8), '2025-11').total;
  assert.deepEqual([old.failed, old.noise, old.sn, old.q20], [null, null, null, null]);
});

// ---------- measurements file ----------

test('CSV comes back the same, in both notations', () => {
  const a = M.measure(abif(standard()), '=a.ab1'), b = { ...instrument(1, 1)[0], noises: null, noise: null, sn: null, q20: null, signals: [1.5, 2, 3, 4], signal: 2.625 };
  for (const dutch of [true, false]) assert.deepEqual(M.fromCsv('\ufeff' + M.toCsv([a, b], dutch)), [a, b]);
});
test('CSV after a visit to Excel, and files that are not ours', () => {
  const a = M.measure(abif(standard()), 'a.ab1'), csv = M.toCsv([a], true).replace('"2026-03-09 14:05:00"', '9-3-2026 14:05');
  assert.equal(M.fromCsv(csv)[0].start, a.start);
  assert.throws(() => M.fromCsv('a,b\r\n1,2'), { code: 'notcsv' });
  assert.throws(() => M.fromCsv(M.toCsv([a], false).replace(',3,4,3,', ',3,x,3,')), { code: 'badcsv' });
});

test('the example shows what it promises', () => assert.equal(states(exampleReads()), 'ok ok falling ok ok fail ok ok'));

// ---------- the same in every tool: keep these ----------

test('tables: separators, quotes and numbers', () => {
  assert.deepEqual(Kit.parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(Kit.parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(['12,4', '1.234,5', '1,234.5', '1.234.567', '-0.5', '1e-3', 'A1', '', '1,2,3'].map(Kit.number), [12.4, 1234.5, 1234.5, 1234567, -0.5, 0.001, null, null, null]);
  assert.equal(Kit.toCsv([['a;b', 1.5, '=1+1', '-3', null]], 'nl'), `\uFEFF"a;b";1,5;'=1+1;-3;\r\n`);
  assert.ok(Kit.isNewer('1.10.0', '1.9.3') && !Kit.isNewer('1.0.0', '1.0.0') && !Kit.isNewer('0.9.9', '1.0.0'));
});

test('Dutch and English have the same texts, and every text that is used exists', () => {
  const gaps = (s) => [...JSON.stringify(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const T of [TEXT, KIT_TEXT]) {
    assert.deepEqual(Object.keys(T.nl).sort(), Object.keys(T.en).sort());
    for (const k of Object.keys(T.nl)) {
      assert.deepEqual(gaps(T.nl[k]), gaps(T.en[k]), k);
      assert.equal(Array.isArray(T.nl[k]) && T.nl[k].length, Array.isArray(T.en[k]) && T.en[k].length, k);
    }
  }
  const source = read('index.html') + read('app.js') + read('kit.js');
  for (const [, k] of source.matchAll(/(?:data-t="|\bt\(')(\w+)["']/g)) if (!k.endsWith('_')) assert.ok(k in TEXT.nl || k in KIT_TEXT.nl, k);
});

test('every element that the code asks for is on the page', () => {
  const html = read('index.html');
  for (const [, id] of (read('app.js') + read('kit.js')).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the build is one file that loads nothing from elsewhere', () => {
  execFileSync(process.execPath, [`${__dirname}/build.js`]);
  const html = read(`dist/${TOOL.file}`);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="(?!data:)|@import/);
});
