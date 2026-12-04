const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require.resolve('./sudoku-generator.js'), 'utf8');
const { findLogicalStep, validationVersion } = vm.runInNewContext(source + '\nSudokuGenerator');
const bits = digits => digits.reduce((mask, digit) => mask | (1 << digit), 0);
const convert = result => result ? JSON.parse(JSON.stringify(result)) : result;

const units = [
  { name: 'row', id: 0, indices: [0, 1, 2, 3, 4, 5, 6, 7, 8], positions: [0, 3, 6, 8] },
  { name: 'column', id: 9, indices: [0, 9, 18, 27, 36, 45, 54, 63, 72], positions: [0, 27, 54, 72] },
  { name: 'box', id: 18, indices: [0, 1, 2, 9, 10, 11, 18, 19, 20], positions: [0, 10, 20, 1] },
];

function fixture(unit, patterns) {
  const masks = Array(81).fill(bits([1, 2, 3, 4, 5, 6, 7, 8, 9]));
  for (const index of unit.indices) masks[index] = bits([4, 5, 6, 7, 8, 9]);
  patterns.forEach((pattern, pos) => { masks[unit.positions[pos]] = bits(pattern); });
  return masks;
}

function check(masks, technique, region, participants, candidates, eliminations) {
  const original = masks.slice();
  assert.deepEqual(convert(findLogicalStep(masks, technique)), {
    technique, level: 'difficult', participatingCells: participants, candidates, regions: [region], eliminations,
  });
  assert.deepEqual(masks, original);
}

for (const unit of units) {
  const [a, b, c, target] = unit.positions;
  test(`hidden pair eliminates extra candidates in a ${unit.name}`, () => {
    const masks = fixture(unit, [[1, 2, 4], [1, 2, 5]]);
    check(masks, 'hidden pair', unit.id, [a, b], [1, 2], [
      {cell: a, candidates: [4]}, {cell: b, candidates: [5]},
    ]);
    masks[c] |= bits([1]);
    assert.equal(findLogicalStep(masks, 'hidden pair'), undefined);
    assert.equal(findLogicalStep(fixture(unit, [[1, 2], [1, 2]]), 'hidden pair'), undefined);
  });

  test(`2-2-3 naked triple eliminates candidates in a ${unit.name}`, () => {
    const masks = fixture(unit, [[1, 2], [2, 3], [1, 2, 3], [1, 3, 8]]);
    check(masks, 'naked triple', unit.id, [a, b, c], [1, 2, 3], [
      {cell: target, candidates: [1, 3]},
    ]);
    masks[c] |= bits([7]);
    assert.equal(findLogicalStep(masks, 'naked triple'), undefined);
    assert.equal(findLogicalStep(fixture(unit, [[1, 2], [2, 3], [1, 2, 3]]), 'naked triple'), undefined);
    assert.equal(findLogicalStep(fixture(unit, [[1, 2], [2, 3], [1, 2, 3], [1, 2, 3]]), 'naked triple'), undefined);
  });

  test(`hidden triple eliminates extra candidates in a ${unit.name}`, () => {
    const masks = fixture(unit, [[1, 2, 4], [2, 3, 5], [1, 3, 6]]);
    check(masks, 'hidden triple', unit.id, [a, b, c], [1, 2, 3], [
      {cell: a, candidates: [4]}, {cell: b, candidates: [5]}, {cell: c, candidates: [6]},
    ]);
    masks[target] |= bits([2]);
    assert.equal(findLogicalStep(masks, 'hidden triple'), undefined);
    assert.equal(findLogicalStep(fixture(unit, [[1, 2], [2, 3], [1, 3]]), 'hidden triple'), undefined);
  });
}

test('subsets cannot combine cells that share no unit', () => {
  const masks = Array(81).fill(bits([1, 2, 3, 4, 5, 6, 7, 8, 9]));
  masks[0] = bits([1, 2]);
  masks[31] = bits([2, 3]);
  masks[62] = bits([1, 2, 3]);
  masks[1] = bits([1, 3, 8]);
  assert.equal(findLogicalStep(masks, 'naked triple'), undefined);
  assert.ok(validationVersion > 1);
});
