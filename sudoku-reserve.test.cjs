const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require.resolve('./sudoku-reserve.js'), 'utf8');
const { create, capacity, attemptLimit } = vm.runInNewContext(source + '\nSudokuReserve');

function setup(batch, levels = ['easy', 'moderate', 'difficult']) {
  const queued = new Map();
  const used = new Set();
  const timers = new Map();
  let nextTimer = 0;
  let time = 0;
  let visible = true;
  let calls = 0;
  const store = Promise.resolve({
    async list() { return [...queued.values()]; },
    async add(item, returning) {
      if (returning) used.delete(item.clues);
      if (queued.has(item.clues) || used.has(item.clues) ||
          [...queued.values()].filter(other => other.level === item.level).length >= capacity) return false;
      queued.set(item.clues, item);
      return true;
    },
    async claim(level, current) {
      const item = [...queued.values()].find(other => other.level === level);
      if (!item || !current()) return;
      queued.delete(item.clues);
      used.add(item.clues);
      return item;
    },
  });
  const reserve = create({
    levels, version: 1, excluded: [], visible: () => visible, store,
    runBatch: options => batch(options, ++calls),
    now: () => time,
    schedule(callback, delay) { timers.set(++nextTimer, {callback, delay}); return nextTimer; },
    cancel(id) { timers.delete(id); },
  });

  async function tick() {
    const [id, entry] = timers.entries().next().value ?? [];
    if (!entry) return false;
    timers.delete(id);
    time += entry.delay;
    entry.callback();
    await flush();
    return true;
  }

  return {reserve, queued, used, tick, calls: () => calls, timers,
    setVisible(value) { visible = value; reserve.wake(); }};
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const item = id => [String(id).padStart(81, '0'), '1'.repeat(81)];

test('replenishes five per level and stops dispatching work when full', async () => {
  const game = setup(async (options, call) => ({record: item(call), used: 1}));
  game.reserve.wake();
  for (let n = 0; n < 16; n++) assert.equal(await game.tick(), true);
  assert.equal(game.queued.size, 15);
  for (const level of ['easy', 'moderate', 'difficult']) {
    assert.equal([...game.queued.values()].filter(value => value.level === level).length, 5);
  }
  assert.equal(game.calls(), 15);
  assert.equal(await game.tick(), false);
  const result = game.reserve.request('difficult', () => true, () => true);
  await game.tick();
  assert.equal(await result, 'ready');
  assert.equal(game.used.size, 1);
  assert.equal(game.calls(), 16);
  assert.equal(game.queued.size, 15);
});

test('72 attempts are bounded and followed by a cooldown', async () => {
  let attempted = 0;
  const game = setup(async ({attempts}) => {
    assert.ok(attempts <= 4);
    attempted += attempts;
    return {record: null, used: attempts};
  }, ['difficult']);
  const result = game.reserve.request('difficult', () => true, () => assert.fail('replaced game'));
  for (let n = 0; n < 18; n++) assert.equal(await game.tick(), true);
  assert.equal(await result, 'exhausted');
  assert.equal(attempted, attemptLimit);
  const retry = game.reserve.request('difficult', () => true, () => assert.fail('replaced game'));
  await game.tick();
  assert.equal(await retry, 'exhausted');
  assert.equal(attempted, attemptLimit);
  assert.ok([...game.timers.values()][0].delay >= 59_000);
});

test('cancelled requests leave late worker results queued and hidden pages pause', async () => {
  let deliver;
  const game = setup(() => new Promise(resolve => { deliver = resolve; }), ['easy']);
  let current = true;
  const result = game.reserve.request('easy', () => current, () => assert.fail('replaced game'));
  await game.tick();
  assert.equal(game.calls(), 1);
  current = false;
  game.setVisible(false);
  deliver({record: item(1), used: 1});
  await flush();
  assert.equal(game.queued.size, 1);
  assert.equal(await game.tick(), false);
  game.setVisible(true);
  await game.tick();
  assert.equal(await result, 'cancelled');
  assert.equal(game.used.size, 0);
});

test('failed saves return claimed puzzles and worker failure is surfaced', async () => {
  const game = setup(async () => { throw Error('worker failed'); }, ['easy']);
  const [clues, answer] = item(1);
  game.queued.set(clues, {clues, answer, level: 'easy', version: 1});
  const result = game.reserve.request('easy', () => true, () => false);
  await game.tick();
  assert.equal(await result, 'unavailable');
  assert.ok(game.queued.has(clues));
  assert.equal(game.used.size, 0);
  game.queued.clear();
  const failure = game.reserve.request('easy', () => true, () => assert.fail('replaced game'));
  await game.tick();
  assert.equal(await failure, 'unavailable');
  assert.equal(await game.tick(), false);
});

test('worker batches stop at four attempts, at a result, or at their time budget', () => {
  const worker = readFileSync(require.resolve('./sudoku-worker.js'), 'utf8');
  function run(attempts, duration, winner) {
    let time = 0;
    let calls = 0;
    let result;
    const context = vm.createContext({
      importScripts() {},
      performance: { now: () => time },
      SudokuGenerator: {
        validationVersion: 7,
        generate(level, seen, options) {
          assert.equal(level, 'difficult');
          assert.equal(seen.has('played'), true);
          assert.equal(options.attempts, 1);
          time += duration;
          calls++;
          return calls === winner ? item(1) : null;
        },
      },
      self: { postMessage: value => { result = value; } },
    });
    vm.runInContext(worker, context);
    context.self.onmessage({data: {level: 'difficult', seen: ['played'], attempts}});
    return result;
  }
  assert.equal(run(72, 2).used, 4);
  assert.equal(run(4, 110).used, 1);
  const successful = run(4, 2, 2);
  assert.equal(successful.used, 2);
  assert.deepEqual(successful.record, item(1));
  assert.equal(successful.version, 7);
});
