const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {performance} = require('node:perf_hooks');
const test = require('node:test');
const vm = require('node:vm');

const source = filename => readFileSync(require.resolve('./' + filename), 'utf8');
const wings = ['x-wing', 'finned x-wing'];
const otherTechniques = ['naked single', 'hidden single', 'locked candidates', 'naked pair', 'hidden pair',
  'naked triple', 'hidden triple', 'remote pairs', 'bug+1'];

test('100 Annoying reserve deliveries are unique, logical, and near the target mix', async t => {
  let seed = 127461;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let result;
  const context = vm.createContext({
    Math: Object.assign(Object.create(Math), {random}),
    performance: {now: () => 0}, // Keep the attempt budget deterministic across test hosts.
    self: {postMessage: value => { result = value; }},
  });
  context.importScripts = filename => vm.runInContext(source(filename), context);
  vm.runInContext(source('sudoku-worker.js'), context);
  const generator = vm.runInContext('SudokuGenerator', context);
  vm.runInContext(source('sudoku-reserve.js'), context);
  const {create} = vm.runInContext('SudokuReserve', context);
  const seen = new Set();
  const queued = [];
  const clueProfiles = new Set();
  const durations = [];
  const batchDurations = [];
  let attempts = 0;
  let spent = 0;
  let refillMs = 0;
  let time = 0;
  let pending;
  let failures = 0;
  let fallbacks = 0;
  let lastTarget;
  const required = {basicOnly: 0, finnedOnly: 0, both: 0, either: 0};
  const used = {basicOnly: 0, finnedOnly: 0, both: 0};

  const reserve = create({
    levels: ['annoying'], version: generator.validationVersion, excluded: [], visible: () => true,
    now: () => time,
    schedule(callback, delay) { pending = {callback, delay}; return pending; },
    cancel() { pending = undefined; },
    store: Promise.resolve({
      async list() { return [...queued]; },
      async add(item) {
        assert.ok(!queued.some(other => other.clues === item.clues) && !seen.has(item.clues));
        assert.equal(item.annoyingValidated, true);
        assert.ok(spent <= 72);
        if (lastTarget && lastTarget !== item.annoyingCategory) fallbacks++;
        queued.push(item);
        durations.push(refillMs);
        refillMs = spent = 0;
        return true;
      },
      async claim(level, current) {
        if (current() && queued.length) return queued.shift();
      },
    }),
    runBatch(options) {
      assert.ok(options.attempts <= 4);
      assert.ok(options.annoyingTarget);
      lastTarget = options.annoyingTarget;
      const start = performance.now();
      context.self.onmessage({data: options});
      const duration = performance.now() - start;
      batchDurations.push(duration);
      refillMs += duration;
      attempts += result.used;
      spent += result.used;
      assert.ok(result.used >= 1 && result.used <= options.attempts && spent <= 72);
      return result;
    },
  });
  async function tick() {
    assert.ok(pending, 'Reserve stopped before filling');
    const {callback, delay} = pending;
    pending = undefined;
    if (delay > 120) {
      assert.equal(spent, 72);
      spent = refillMs = 0;
      failures++;
    }
    time += delay;
    callback();
    await new Promise(resolve => setImmediate(resolve));
  }
  async function fill() {
    let ticks = 0;
    while (queued.length < 5 && ticks++ < 200) await tick();
    assert.equal(queued.length, 5);
  }

  reserve.wake();
  for (let index = 0; index < 100; index++) {
    await fill();
    const {clues, answer, annoyingCategory} = queued[0];
    const delivery = reserve.request('annoying', () => true, ([actual, solution]) => {
      assert.equal(actual, clues);
      assert.equal(solution, answer);
      assert.ok(!seen.has(clues));
      seen.add(clues);
      return true;
    });
    await tick();
    assert.equal(await delivery, 'ready');
    const rows = Array(9).fill(0);
    const columns = Array(9).fill(0);
    for (const [cell, digit] of Array.from(clues, Number).entries()) {
      if (digit) {
        rows[Math.floor(cell / 9)]++;
        columns[cell % 9]++;
      }
    }
    clueProfiles.add([rows.sort().join(''), columns.sort().join('')].sort().join('/'));
    const proof = generator.search(Array.from(clues, Number), 2);
    assert.equal(proof.count, 1);
    assert.equal(proof.answer, answer);
    const rating = generator.logicalSolve(clues);
    assert.equal(rating.solved, true);
    assert.equal(rating.answer, answer);
    assert.equal(generator.logicalSolve(clues, {techniqueNames: otherTechniques}).solved, false);
    for (const step of rating.steps) {
      if (step.placement) assert.equal(step.placement.digit, Number(answer[step.placement.cell]));
      for (const {cell, candidates} of step.eliminations) assert.ok(!candidates.includes(Number(answer[cell])));
    }

    const usedBasic = rating.steps.some(step => step.technique === wings[0]);
    const usedFinned = rating.steps.some(step => step.technique === wings[1]);
    assert.ok(usedBasic || usedFinned);
    used[usedBasic && usedFinned ? 'both' : usedBasic ? 'basicOnly' : 'finnedOnly']++;
    const needsBasic = !generator.logicalSolve(clues, {techniqueNames: [...otherTechniques, wings[1]]}).solved;
    const needsFinned = !generator.logicalSolve(clues, {techniqueNames: [...otherTechniques, wings[0]]}).solved;
    required[needsBasic && needsFinned ? 'both' : needsBasic ? 'basicOnly' : needsFinned ? 'finnedOnly' : 'either']++;
    assert.equal(annoyingCategory, needsFinned ? 'finned' : needsBasic ? 'basic' : 'either');
  }
  assert.equal(seen.size, 100);
  assert.ok(clueProfiles.size >= 40);
  assert.ok(required.basicOnly >= 60 && required.basicOnly <= 80, JSON.stringify(required));
  durations.sort((a, b) => a - b);
  batchDurations.sort((a, b) => a - b);
  const percentile = (values, fraction) => values[Math.ceil(values.length * fraction) - 1];
  t.diagnostic(JSON.stringify({successfulRefills: durations.length, failures, fallbacks, attempts,
    used, required, clueProfiles: clueProfiles.size, medianMs: percentile(durations, .5), p95Ms: percentile(durations, .95),
    batchP95Ms: percentile(batchDurations, .95), batchMaxMs: batchDurations.at(-1)}));
});
