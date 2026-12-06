const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
for (const filename of ['sudoku-generator.js', 'sudoku-teaching.js']) {
  vm.runInContext(readFileSync(require.resolve('./' + filename), 'utf8'), context);
}
const {findXWing} = vm.runInContext('SudokuTeaching', context);
const screenshots = [
 ['Brave',`1 4 89 3 78 2 79 5 6
367 2 5 9 67 1 4 8 37
36789 368 3689 568 45678 468 379 2 1
46 9 1 58 2 3 78 46 57
5 368 368 4 1 7 2 36 9
34 7 2 568 5689 689 38 1 345
38 1 7 2 48 5 6 9 34
2 5 3469 7 469 469 1 34 8
689 68 4689 1 3 4689 5 7 2`,'040300056 005901480 000000000 091023000 000400200 070000010 007005090 200700108 000030002'],
 ['Chrome',`7 2 3 6 5 8 1 49 49
8 46 1 2 9 47 367 37 5
9 46 5 14 17 3 67 2 8
2 7 6 89 3 5 4 89 1
1 3 8 49 27 46 27 5 69
5 9 4 18 12 67 23 378 36
3 1 9 5 4 2 8 6 7
6 5 2 7 8 1 9 34 34
4 8 7 3 6 9 5 1 2`,'000608100 000290005 005003028 200000001 038000000 594000000 009042060 602781900 407060510']
];

function fixture([name, text, clues], transpose = false) {
  const tokens = text.trim().split(/\s+/);
  const order = tokens.map((_, index) => transpose ? (index % 9) * 9 + Math.floor(index / 9) : index);
  return {
    name, difficulty: 'difficult', generated: true,
    puzzle: order.map(index => clues.replaceAll(' ', '')[index]).join(''),
    entries: order.map(index => tokens[index].length === 1 ? Number(tokens[index]) : 0),
    notes: order.map(index => tokens[index].length === 1 ? [] : Array.from(tokens[index], Number)),
  };
}

const plain = result => JSON.parse(JSON.stringify(result));

test('Brave and Chrome lessons use the pictured corners and exact visible eliminations', () => {
  const expected = [
    {corners: [9, 17, 54, 62], targets: [18, 45, 53], digit: 3},
    {corners: [22, 24, 40, 42], targets: [15], digit: 7},
  ];
  screenshots.forEach((screenshot, i) => {
    const {entries, notes} = fixture(screenshot);
    const before = JSON.stringify({entries, notes});
    const move = plain(findXWing(entries, notes));
    assert.equal(move.xWing.orientation, 'row');
    assert.deepEqual(move.xWing.corners, expected[i].corners);
    assert.deepEqual(move.candidates, [expected[i].digit]);
    assert.deepEqual(move.eliminations.map(({cell}) => cell), expected[i].targets);
    assert.ok(move.eliminations.every(({candidates}) => candidates[0] === expected[i].digit));
    assert.equal(JSON.stringify({entries, notes}), before);
  });
});

test('a transposed Brave puzzle teaches a column-based X-Wing', () => {
  const {entries, notes} = fixture(screenshots[0], true);
  const move = plain(findXWing(entries, notes));
  assert.equal(move.xWing.orientation, 'column');
  assert.deepEqual(move.xWing.corners, [1, 73, 6, 78]);
  assert.deepEqual(move.eliminations, [{cell: 2, candidates: [3]}, {cell: 5, candidates: [3]}, {cell: 77, candidates: [3]}]);
});

test('unverified marks, unmarked corners, and completed eliminations do not offer a lesson', () => {
  const chrome = fixture(screenshots[1]);
  const deletedCorrectNote = chrome.notes.map((marks, index) => index === 24 ? [7] : marks);
  assert.equal(findXWing(chrome.entries, deletedCorrectNote), null);
  const noCorners = chrome.notes.map(() => []);
  assert.equal(findXWing(chrome.entries, noCorners), null);
  chrome.notes[15] = [3, 6];
  assert.equal(findXWing(chrome.entries, chrome.notes), null);
});
