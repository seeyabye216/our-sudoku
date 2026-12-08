const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
for (const filename of ['sudoku-generator.js', 'sudoku-teaching.js', 'sudoku-practice.js']) {
  vm.runInContext(readFileSync(require.resolve('./' + filename), 'utf8'), context);
}
const [generator, practice] = vm.runInContext('[SudokuGenerator, SudokuPractice]', context);
const technique = practice.techniques['x-wing'];

test('every X-Wing practice position is distinct, verified, and has complete legal pencil marks', () => {
  const starts = new Set();
  const positions = new Set();
  const digits = {row: new Set(), column: new Set()};
  const orientations = {row: 0, column: 0};
  const sizes = new Set();
  const noteCounts = new Set();
  let alternateExamples = 0;

  for (const [index, [clues, position, digit, orientation]] of technique.examples.entries()) {
    assert.ok(!starts.has(clues) && !positions.has(position));
    starts.add(clues);
    positions.add(position);
    const {entries, notes, guide, moves} = practice.example(technique, index);
    assert.ok(guide, 'Missing guided move in example ' + index);
    assert.ok(entries.includes(0));
    const answer = generator.search(Array.from(clues, Number), 2);
    assert.equal(answer.count, 1);
    const solved = generator.logicalSolve(entries);
    assert.ok(solved.solved);
    assert.equal(solved.answer, answer.answer);
    const prefix = Array.from(clues, Number);
    for (const {placement} of generator.logicalSolve(clues).steps) {
      if (prefix.join('') === position) break;
      if (placement) prefix[placement.cell] = placement.digit;
    }
    assert.equal(prefix.join(''), position, 'Position follows a logical prefix');

    for (const [i, marks] of notes.entries()) {
      const blocked = new Set(entries.filter((_, j) =>
        Math.floor(i / 9) === Math.floor(j / 9) || i % 9 === j % 9 ||
        (Math.floor(i / 27) === Math.floor(j / 27) && Math.floor(i % 9 / 3) === Math.floor(j % 9 / 3))));
      const expected = entries[i] ? [] : Array.from({length: 9}, (_, i) => i + 1).filter(n => !blocked.has(n));
      assert.deepEqual([...marks], expected);
    }

    for (const move of moves) {
      assert.equal(new Set(move.xWing.corners).size, 4);
      assert.ok(move.eliminations.length);
      for (const {cell, candidates: [candidate]} of move.eliminations) {
        assert.ok(notes[cell].includes(candidate));
        assert.notEqual(Number(answer.answer[cell]), candidate);
      }
    }
    if (moves.length > 1) alternateExamples++;
    orientations[orientation]++;
    digits[orientation].add(digit);
    const {corners} = guide.xWing;
    const rows = corners.map(cell => Math.floor(cell / 9));
    const columns = corners.map(cell => cell % 9);
    sizes.add([Math.max(...rows) - Math.min(...rows), Math.max(...columns) - Math.min(...columns)].join('×'));
    for (const cell of corners) noteCounts.add(notes[cell].length);
  }

  assert.deepEqual(orientations, {row: 16, column: 16});
  assert.equal(digits.row.size, 9);
  assert.equal(digits.column.size, 9);
  assert.ok(sizes.size > 4 && noteCounts.size > 2 && alternateExamples > 0);
});

test('practice deck survives reopening and cycles only after every example has appeared', () => {
  const size = technique.examples.length;
  const stored = new Map();
  const storage = {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)};
  const start = practice.createDeck(size, storage, () => 0.4);
  const first = Array.from({length: 12}, start);
  const reopen = practice.createDeck(size, storage, () => 0.4);
  const cycle = [...first, ...Array.from({length: size - first.length}, reopen)];
  assert.equal(new Set(cycle).size, size);
  assert.notEqual(reopen(), cycle.at(-1));
  assert.deepEqual([...stored.keys()], ['our-sudoku-practice-x-wing-v1']);
});
