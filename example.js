/* An invented instrument with 8 capillaries and 40 runs. Capillary 6 gets blocked, capillary 3 slowly loses
   signal, and run 22 fails as a whole. Every number here is made up. */
globalThis.exampleReads = () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const reads = [], two = (n) => String(n).padStart(2, '0');
  for (let run = 0; run < 40; run++) {
    const day = new Date(Date.UTC(2026, 0, 5 + Math.floor(run / 2) * 3)), start = `${day.toISOString().slice(0, 10)} ${run % 2 ? '14' : '09'}:${two(10 + (run % 7) * 5)}:00`;
    const level = 1500 * 2 ** (0.3 * normal() - run / 80);
    for (let lane = 1; lane <= 8; lane++) {
      const dead = run === 21 || (lane === 6 && run > 34) || random() < 0.02;
      const signal = dead ? 30 + 10 * random() : level * 2 ** (0.45 * normal() - (lane === 3 ? run / 14 : 0));
      const noise = (lane === 6 && run > 34 ? 11 : 7) * 2 ** (0.12 * normal());
      const signals = [0.9, 0.8, 1.25, 1.05].map((f) => signal * f * 2 ** (0.1 * normal())), noises = [0.95, 0.9, 1.2, 0.95].map((f) => noise * f);
      const number = run * 8 + lane;
      reads.push(Monitor.complete({ machine: 'EXAMPLE-8', model: '', run: `Run_${run + 1}`, start, collected: '', lane, lanes: 8, well: 'ABCDEFGH'[lane - 1] + ((run % 12) + 1),
        sample: `sample ${number}`, file: `example_${number}.ab1`, signals, noises, q20: dead ? Math.floor(20 * random()) : Math.round(640 + 60 * normal() - 25 * Math.max(0, Math.log2(300 / signal))) }));
    }
  }
  return reads;
};
