/* Signal and noise per capillary from Sanger .ab1 files, and the rules that point out a bad capillary.
   No dependencies, no network. Loaded as a classic script so index.html also works from disk (file://).

   Every read is compared with the other capillaries of the same run. That cancels what a whole run shares
   (chemistry, polymer, injection), so what is left over many runs belongs to the capillary. */
globalThis.Monitor = (() => {
  'use strict';
  const LIMIT = 25; // signal to noise; DNA Sequencing by CE Chemistry Guide (4305080): basecalling can work "as low as 25"
  const READABLE = 100; // bases of Q20 or better: with this many a read did not fail, whatever its signal
  const BASES = 'ACGT';
  const FLAGS = ['fail', 'falling', 'weak', 'noisy']; // verdicts that need attention, worst first
  const latin1 = (u8) => Array.from(u8, (c) => String.fromCharCode(c)).join('');
  // The code is what the interface translates; the message is for developers.
  const fail = (code, message) => Object.assign(new Error(message), { code });

  // ---------- ABIF file format (big-endian, 28-byte directory entries) ----------

  function readAbif(u8) {
    if (u8.length < 128 || latin1(u8.subarray(0, 4)) !== 'ABIF') throw fail('notabif', 'not an ABIF (.ab1) file');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const count = dv.getInt32(18), dir = dv.getInt32(26);
    if (count < 0 || dir < 0 || dir + 28 * count > u8.length) throw fail('truncated', 'file is truncated');
    const tags = new Map();
    for (let i = 0; i < count; i++) {
      const at = dir + 28 * i, size = dv.getInt32(at + 16), where = size <= 4 ? at + 20 : dv.getInt32(at + 20);
      if (size < 0 || where < 0 || where + size > u8.length) throw fail('truncated', 'file is truncated');
      tags.set(latin1(u8.subarray(at, at + 4)) + dv.getInt32(at + 4), { type: dv.getInt16(at + 8), data: u8.subarray(where, where + size) });
    }
    return tags;
  }

  function value(tag) {
    if (!tag || !tag.data.length) return null;
    const { type, data } = tag, dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const all = (step, get) => Array.from({ length: Math.floor(data.length / step) }, (_, i) => get(i * step));
    if (type === 4) return all(2, (i) => dv.getInt16(i));
    if (type === 5) return all(4, (i) => dv.getInt32(i));
    if (type === 7) return all(4, (i) => dv.getFloat32(i));
    if (type === 18) return latin1(data.subarray(1, 1 + data[0])).trim();
    if (type === 19 || type === 2) return latin1(data).replace(/\0[^]*$/, '').trim();
    return data;
  }

  const two = (n) => String(n).padStart(2, '0');
  function moment(date, time) { // "2026-03-09 14:05:00": sorts as text and has no time zone to go wrong
    if (!date || date.data.length < 4 || !time || time.data.length < 3) return '';
    const [h, l, m, d] = date.data, [hh, mm, ss] = time.data, y = h * 256 + l;
    return y ? `${y}-${two(m)}-${two(d)} ${two(hh)}:${two(mm)}:${two(ss)}` : '';
  }

  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

  /** One read: which instrument, run and capillary, and the values the instrument's own software stored. */
  function measure(u8, file) {
    const tags = readAbif(u8), get = (k) => value(tags.get(k));
    const level = get('S/N%1'), noise = get('NOIS1'), lane = get('LANE1')?.[0], order = get('FWO_1');
    const start = moment(tags.get('RUND1'), tags.get('RUNT1'));
    if (!level || level.length < 4 || !/^[ACGT]{4}$/.test(order || '')) throw fail(tags.has('S/N%1') || tags.has('PBAS2') || tags.has('PBAS1') ? 'nosignal' : 'nobases', 'no signal level (S/N%) in this file');
    if (!(lane > 0) || !start) throw fail('norun', 'no capillary number or run date in this file');
    const byBase = (a) => (a && a.length >= 4 ? [...BASES].map((b) => a[order.indexOf(b)]) : null);
    const quals = tags.get('PCON2')?.data || tags.get('PCON1')?.data;
    // Basecallers before KB store neither noise nor quality; their quality values are all zero.
    const rated = quals?.length && (noise || quals.some((q) => q > 0));
    return complete({
      machine: get('MCHN1') || '?', model: get('HCFG3') || get('MODL1') || '', run: get('RunN1') || '', start, collected: moment(tags.get('RUND3'), tags.get('RUNT3')),
      lane, lanes: get('NLNE1')?.[0] || 0, well: get('TUBE1') || '', sample: get('SMPL1') || '', file,
      signals: byBase(level), noises: byBase(noise), q20: rated ? quals.reduce((n, q) => n + (q >= 20 && q < 100), 0) : null,
    });
  }

  function complete(r) {
    r.signal = mean(r.signals);
    r.noise = r.noises && r.noises.every((v) => v > 0) ? mean(r.noises) : null;
    r.sn = r.noise ? mean(r.signals.map((s, i) => s / r.noises[i])) : null;
    return r;
  }

  const machineKey = (r) => r.machine.toLowerCase();
  const readKey = (r) => [machineKey(r), r.start, r.run, r.collected, r.lane, r.well].join('|');

  // ---------- statistics ----------

  function median(a) {
    if (!a.length) return null;
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /** Mann-Kendall test with the Theil-Sen slope: is there a steady trend, and how large is it from first to last? */
  function trend(y) {
    const n = y.length, slopes = [];
    let s = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { s += Math.sign(y[j] - y[i]); slopes.push((y[j] - y[i]) / (j - i)); }
    const z = n > 2 ? (s - Math.sign(s)) / Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18) : 0;
    return { z, change: n > 1 ? median(slopes) * (n - 1) : 0 };
  }
  const STEADY = 3.7; // z, about 1 in 10,000 by chance in one direction, because up to 96 capillaries are tested at once
  const steady = (y, sign) => { // at least 10 values, and at least doubled or halved (values are log2)
    const last = y.slice(-30);
    if (last.length < 10) return null;
    const t = trend(last);
    return t.z * sign >= STEADY && t.change * sign >= 1 ? { change: 2 ** t.change, n: last.length } : null;
  };

  /** Reads of one injection belong together. One run name can hold several injections on small instruments. */
  function groupRuns(reads) {
    const split = (list, key) => { const m = new Map(); for (const r of list) { const k = key(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return [...m.values()]; };
    const clash = (list) => new Set(list.map((r) => r.lane)).size < list.length;
    const wellOrder = (r) => { const m = /^([A-P])0?(\d+)$/i.exec(r.well); return m ? two(m[2]) + m[1].toUpperCase() : r.well; };
    const groups = split(reads, (r) => r.start + '|' + r.run).flatMap((g) => {
      if (!clash(g)) return [g];
      return split(g, (r) => r.collected).flatMap((h) => {
        if (!clash(h)) return [h];
        const seen = new Map(), rounds = [];
        for (const r of [...h].sort((a, b) => wellOrder(a).localeCompare(wellOrder(b)))) {
          const k = seen.get(r.lane) || 0;
          seen.set(r.lane, k + 1);
          (rounds[k] ||= []).push(r);
        }
        return rounds;
      });
    });
    const time = (g) => g[0].start + '|' + g[0].collected;
    return groups.sort((a, b) => time(a).localeCompare(time(b))).map((g) => ({ start: g[0].start, name: g[0].run, reads: new Map(g.map((r) => [r.lane, r])) }));
  }

  /** "blank, ntc" skips samples that have one of these as a separate word in their name. */
  function skipper(words) {
    const list = words.split(',').map((w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
    if (!list.length) return () => false;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${list.join('|')})($|[^\\p{L}\\p{N}])`, 'iu');
    return (r) => re.test(r.sample);
  }

  /** Chance of k or more hits in n tries. */
  function tail(k, n, p) {
    let sum = 0, c = 1; // c = n over i
    for (let i = 0; i <= n; i++) { if (i >= k) sum += c * p ** i * (1 - p) ** (n - i); c = (c * (n - i)) / (i + 1); }
    return sum;
  }

  /** All reads of one instrument in, runs in time order and a verdict per capillary out. */
  function judge(all, { limit = LIMIT, from = '', skip = '' } = {}) {
    const ignore = skipper(skip), dated = all.filter((r) => r.start.slice(0, 10) >= from), reads = dated.filter((r) => !ignore(r));
    const runs = groupRuns(reads);
    const count = reads.reduce((n, r) => Math.max(n, r.lane, r.lanes), 0);
    const caps = Array.from({ length: count }, (_, i) => ({ lane: i + 1, points: [] }));
    const some = (list, k) => median(list.map((r) => r[k]).filter((v) => v !== null));
    const failed = (r) => (r.sn === null ? null : r.sn < limit && !(r.q20 >= READABLE));
    const worked = (list) => list.filter((r) => !failed(r)), mostly = (list) => list.length - worked(list).length > list.length / 2;
    runs.forEach((run, at) => {
      const list = [...run.reads.values()];
      run.mid = Object.fromEntries(['signal', 'noise', 'sn', 'q20'].map((k) => [k, some(list, k)]));
      run.failed = list.length > 2 && mostly(list);
      for (const r of list) {
        const rest = list.filter((o) => o !== r), good = worked(rest), p = { at, read: r, failed: failed(r) };
        // A run where the others failed too says nothing about this capillary.
        if (rest.length >= 2 && !mostly(rest)) {
          p.signal = Math.log2(Math.max(r.signal, 1) / Math.max(some(good, 'signal'), 1));
          const noise = some(good, 'noise');
          if (r.noise && noise) p.noise = Math.log2(r.noise / noise);
        }
        caps[r.lane - 1].points.push(p);
      }
    });

    const useful = (c) => c.points.filter((p) => p.signal !== undefined);
    const tally = caps.map((c) => { const rated = useful(c).filter((p) => p.failed !== null); return { n: rated.length, bad: rated.filter((p) => p.failed).length }; });
    const total = tally.reduce((s, t) => ({ n: s.n + t.n, bad: s.bad + t.bad }), { n: 0, bad: 0 });
    caps.forEach((c, i) => {
      const used = useful(c), rated = used.filter((p) => p.failed !== null);
      let streak = 0;
      while (streak < rated.length && rated[rated.length - 1 - streak].failed) streak++;
      // At least three failures among the last ten, and too many to be chance given how often the other capillaries fail.
      const rate = Math.min(0.9, (total.bad - tally[i].bad + 1) / (total.n - tally[i].n + 2));
      const last = rated.slice(-10), n = last.filter((p) => p.failed).length, rare = 0.01 / count;
      const row = streak >= 3 && rate ** streak < rare, many = n >= 3 && tail(n, last.length, rate) < rare;
      const often = (list, hit) => { const last = list.slice(-8), n = last.filter(hit).length; return last.length >= 5 && n >= 0.75 * last.length ? { n, of: last.length } : null; };
      const sound = used.filter((p) => !p.failed), noisy = sound.filter((p) => p.noise !== undefined), fall = steady(sound.map((p) => p.signal), -1);
      const weak = often(sound, (p) => p.signal < -1), loud = often(noisy, (p) => p.noise > Math.log2(1.5));
      Object.assign(c, { n: c.points.length, used: used.length, fails: c.points.filter((p) => p.failed).length, streak,
        rel: used.length ? 2 ** median(used.map((p) => p.signal)) : null },
      Object.fromEntries(['signal', 'noise', 'sn', 'q20'].map((k) => [k, some(c.points.map((p) => p.read), k)])));
      if (row || many) Object.assign(c, { state: 'fail', why: row ? { n: streak, of: streak } : { n, of: last.length } });
      else if (fall) Object.assign(c, { state: 'falling', why: { pct: Math.round(100 * fall.change), n: fall.n } });
      else if (weak) Object.assign(c, { state: 'weak', why: weak });
      else if (loud) Object.assign(c, { state: 'noisy', why: loud });
      else c.state = !c.n ? 'none' : used.length < 5 ? 'few' : 'ok';
    });

    // The instrument as a whole: medians of the runs that worked.
    const whole = runs.filter((r) => !r.failed && r.reads.size > 2), logs = (k) => whole.map((r) => r.mid[k]).filter((v) => v > 0).map(Math.log2);
    return { runs, caps, count, skipped: dated.length - reads.length, failedRuns: runs.filter((r) => r.failed).length,
      falling: steady(logs('signal'), -1), rising: steady(logs('noise'), 1) };
  }

  // ---------- report per month ----------

  const monthOf = (r) => r.start.slice(0, 7);

  /** Totals per month, oldest first. `result` comes from judge(). Medians leave out failed reads. */
  function months(result) {
    const list = new Map(), all = result.caps.flatMap((c) => c.points);
    for (const run of result.runs) {
      const k = monthOf(run);
      if (!list.has(k)) list.set(k, { month: k, runs: 0, failedRuns: 0, points: [] });
      list.get(k).runs++;
      if (run.failed) list.get(k).failedRuns++;
    }
    for (const p of all) list.get(monthOf(result.runs[p.at])).points.push(p);
    return [...list.values()].map(({ points, ...m }) => {
      const good = points.filter((p) => !p.failed), rated = points.filter((p) => p.failed !== null);
      return { ...m, reads: points.length, failed: rated.length ? rated.filter((p) => p.failed).length : null,
        ...Object.fromEntries(['sn', 'signal', 'noise', 'q20'].map((k) => [k, median(good.map((p) => p.read[k]).filter((v) => v !== null))])) };
    });
  }

  /** One month, judged with everything known at its end and nothing later, next to the month with runs before it. */
  function monthReport(all, month, options = {}) {
    const upTo = (m) => judge(all.filter((r) => monthOf(r) <= m), options);
    const now = upTo(month), list = months(now), at = list.findIndex((m) => m.month === month);
    if (at < 0) return null;
    const before = at ? upTo(list[at - 1].month) : null, first = now.runs.findIndex((r) => monthOf(r) === month);
    const flagged = (j) => j.caps.filter((c) => FLAGS.includes(c.state)), was = (lane) => before?.caps[lane - 1]?.state;
    const caps = now.caps.map((c) => ({ ...c, points: c.points.filter((p) => p.at >= first).map((p) => ({ ...p, at: p.at - first })) }));
    return { month, total: list[at], previous: at ? list[at - 1] : null, history: list.slice(Math.max(0, at - 11), at + 1),
      runs: now.runs.slice(first), caps, count: now.count, judged: now.caps.some((c) => c.state !== 'none' && c.state !== 'few'),
      flagged: flagged({ caps }).sort((a, b) => FLAGS.indexOf(a.state) - FLAGS.indexOf(b.state) || a.lane - b.lane)
        .map((c) => ({ ...c, isNew: before ? !FLAGS.includes(was(c.lane)) : null })),
      gone: before ? flagged(before).map((c) => c.lane).filter((lane) => !FLAGS.includes(now.caps[lane - 1].state)) : [],
      falling: now.falling, rising: now.rising };
  }

  // ---------- measurements as CSV, so old runs do not have to be opened again ----------

  const TEXTS = ['machine', 'model', 'run', 'start', 'collected', 'well', 'sample', 'file'], NUMBERS = ['lane', 'lanes', 'q20'];
  const HEAD = ['instrument', 'model', 'run', 'run_start', 'collection_start', 'well', 'sample', 'file', 'capillary', 'capillaries', 'bases_q20',
    ...[...BASES].map((b) => 'signal_' + b), ...[...BASES].map((b) => 'noise_' + b), 'signal', 'noise', 'signal_to_noise'];

  function toCsv(reads, dutch) { // Excel expects semicolons where the comma is the decimal sign
    const text = (v) => `"${v.replace(/"/g, '""').replace(/^[=+\-@\t]/, "'$&")}"`; // a leading = would run as a formula in Excel
    const num = (v) => { const s = v === null ? '' : String(Math.round(v * 1000) / 1000); return dutch ? s.replace('.', ',') : s; };
    const row = (r) => [...TEXTS.map((k) => text(r[k])), ...NUMBERS.map((k) => num(r[k])), ...r.signals.map(num), ...(r.noises || [null, null, null, null]).map(num), num(r.signal), num(r.noise), num(r.sn)];
    return [HEAD, ...reads.map(row)].map((r) => r.join(dutch ? ';' : ',')).join('\r\n') + '\r\n';
  }

  function fromCsv(text) {
    text = text.replace(/^\ufeff/, '');
    const sep = text.startsWith(HEAD[0] + ';') || text.startsWith(`"${HEAD[0]}";`) ? ';' : ',', rows = [[]];
    const re = new RegExp(`("(?:[^"]|"")*"|[^${sep}"\\r\\n]*)(${sep}|\\r?\\n|$)`, 'y');
    for (let m; re.lastIndex < text.length && (m = re.exec(text));) {
      rows.at(-1).push(m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]);
      if (m[2] !== sep) rows.push([]);
    }
    if (HEAD.some((h, i) => rows[0][i] !== h)) throw fail('notcsv', 'not a measurements file of this program');
    const num = (s) => (s === '' ? null : Number(sep === ';' ? s.replace(',', '.') : s));
    return rows.slice(1).filter((r) => r.length > 1).map((c) => {
      const r = {};
      TEXTS.forEach((k, i) => { r[k] = (c[i] || '').replace(/^'(?=[=+\-@\t])/, ''); });
      NUMBERS.forEach((k, i) => { r[k] = num(c[8 + i] ?? ''); });
      r.start = excelDate(r.start); r.collected = excelDate(r.collected);
      r.signals = c.slice(11, 15).map(num);
      r.noises = c.slice(15, 19).map(num);
      if (r.noises.includes(null)) r.noises = null;
      if (c.length < 19 || !Number.isInteger(r.lane) || r.lane < 1 || r.lane > 384 || !(r.lanes >= 0 && r.lanes <= 384) || !r.start || [...r.signals, ...(r.noises || []), r.q20 ?? 0].some((v) => !Number.isFinite(v))) throw fail('badcsv', 'damaged measurements file');
      return complete(r);
    });
  }
  /** Excel rewrites dates when it saves a CSV; day-month order is assumed, as in the Netherlands. */
  function excelDate(s) {
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) || !s) return s;
    const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4}) (\d{1,2}):(\d\d)(?::(\d\d))?$/.exec(s);
    if (!m || m[2] > 12) throw fail('badcsv', 'unreadable date');
    return `${m[3]}-${two(m[2])}-${two(m[1])} ${two(m[4])}:${m[5]}:${m[6] || '00'}`;
  }

  return { LIMIT, BASES, FLAGS, months, monthReport, readAbif, measure, complete, machineKey, readKey, median, trend, groupRuns, judge, toCsv, fromCsv };
})();
if (typeof module !== 'undefined') module.exports = globalThis.Monitor;
