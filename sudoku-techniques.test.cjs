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

test('Remote Pairs eliminates both candidates seen at opposite ends of a four-cell chain', () => {
  const masks = Array(81).fill(0);
  const chain = [24, 60, 80, 73];
  for (const index of chain) masks[index] = bits([2, 3]);
  masks[19] = bits([2, 3, 9]);
  const result = convert(findLogicalStep(masks, 'remote pairs'));
  assert.deepEqual(result, {
    technique: 'remote pairs', level: 'difficult', participatingCells: chain,
    candidates: [2, 3], regions: [15, 26, 8],
    connections: [{from: 24, to: 60, regions: [15]}, {from: 60, to: 80, regions: [26]},
      {from: 80, to: 73, regions: [8]}],
    eliminations: [{cell: 19, candidates: [2, 3]}],
  });
  const oddCycle = masks.slice();
  oddCycle[61] = bits([2, 3]);
  assert.equal(findLogicalStep(oddCycle, 'remote pairs'), undefined);
  const broken = masks.slice();
  broken[60] = bits([2, 3, 8]);
  assert.equal(findLogicalStep(broken, 'remote pairs'), undefined);
  masks[19] = 0;
  masks[62] = bits([2, 3, 9]); // Sees chain cells, but not both required endpoints.
  assert.equal(findLogicalStep(masks, 'remote pairs'), undefined);
});

for (const orientation of ['row', 'column']) {
  test(`basic ${orientation} X-Wing records corners and eliminates only from cover lines`, () => {
    const masks = Array(81).fill(0);
    const transpose = i => orientation === 'row' ? i : (i % 9) * 9 + Math.floor(i / 9);
    const corners = [11, 16, 56, 61].map(transpose);
    for (const index of corners) masks[index] = bits([4, 6]);
    const cell = transpose(74);
    const outside = transpose(73);
    masks[cell] = bits([4, 9]);
    masks[outside] = bits([4, 9]);
    const baseRegions = orientation === 'row' ? [1, 6] : [10, 15];
    const coverRegions = orientation === 'row' ? [11, 16] : [2, 7];
    assert.deepEqual(convert(findLogicalStep(masks, 'x-wing')), {
      technique: 'x-wing', level: 'difficult', participatingCells: corners,
      candidates: [4], regions: [...baseRegions, ...coverRegions],
      eliminations: [{cell, candidates: [4]}],
      xWing: {orientation, corners, baseRegions, coverRegions},
    });
    masks[transpose(14)] = bits([4, 8]); // An extra candidate on a base line breaks the wing.
    assert.equal(findLogicalStep(masks, 'x-wing'), undefined);
    masks[transpose(14)] = 0;
    masks[cell] = 0;
    assert.equal(findLogicalStep(masks, 'x-wing'), undefined);
  });
}

test('BUG+1 requires one trivalue cell, valid parity across every unit, and verified uniqueness', () => {
  const { logicalSolve, search } = vm.runInNewContext(source + '\nSudokuGenerator');
  const clues = '203108000008400000000005000000067000000080754000000302005012900060300807007000000';
  const grid = Array.from(clues, Number);
  const unitsAt = index => {
    const row = Math.floor(index / 9), col = index % 9;
    return [row, 9 + col, 18 + Math.floor(row / 3) * 3 + Math.floor(col / 3)];
  };
  const candidates = grid.map((digit, index) => {
    if (digit) return 0;
    const occupied = grid.filter((value, other) => value &&
      unitsAt(index).some(unit => unitsAt(other).includes(unit)));
    return bits([1, 2, 3, 4, 5, 6, 7, 8, 9].filter(value => !occupied.includes(value)));
  });
  const rating = logicalSolve(clues);
  assert.equal(rating.solved, true);
  for (const step of rating.steps) {
    if (step.technique === 'bug+1') break;
    for (const removal of step.eliminations) candidates[removal.cell] &= ~bits(removal.candidates);
    if (step.placement) {
      grid[step.placement.cell] = step.placement.digit;
      candidates[step.placement.cell] = 0;
    }
  }
  const step = convert(findLogicalStep(candidates, 'bug+1', {grid, clues}));
  assert.deepEqual(step.placement, {cell: 25, digit: 3});
  assert.deepEqual(step.candidates, [3, 7, 8]);
  assert.deepEqual(step.regions, [2, 16, 20]);
  assert.deepEqual(step.eliminations.find(item => item.cell === 25), {cell: 25, candidates: [7, 8]});
  assert.equal(step.participatingCells.length, grid.filter(digit => !digit).length);
  assert.equal(findLogicalStep(candidates, 'bug+1'), undefined);

  const multiple = '0'.repeat(81);
  assert.equal(search(Array.from(multiple, Number), 2).count, 2);
  assert.equal(findLogicalStep(candidates, 'bug+1', {grid, clues: multiple}), undefined);
  const invalid = grid.slice();
  invalid[25] = 4;
  assert.equal(findLogicalStep(candidates, 'bug+1', {grid: invalid, clues}), undefined);
  const allBivalue = candidates.slice();
  allBivalue[25] &= ~bits([3]);
  assert.equal(findLogicalStep(allBivalue, 'bug+1', {grid, clues}), undefined);
  const twoTrivalue = candidates.slice();
  twoTrivalue[1] |= bits([9]) & ~twoTrivalue[1];
  assert.equal(findLogicalStep(twoTrivalue, 'bug+1', {grid, clues}), undefined);
  const wrongParity = candidates.slice();
  wrongParity[1] = bits([2, 9]);
  assert.equal(findLogicalStep(wrongParity, 'bug+1', {grid, clues}), undefined);
});

test('X-Wing classification verifies that disabling X-Wing stalls the solver', () => {
  const { logicalSolve, requiresXWing, search } = vm.runInNewContext(source + '\nSudokuGenerator');
  const clues = '203108000008400000000005000000067000000080754000000302005012900060300807007000000';
  const unique = search(Array.from(clues, Number), 2);
  assert.equal(unique.count, 1);
  assert.equal(requiresXWing([clues, unique.answer]), true);
  const easy = '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
  assert.equal(requiresXWing([easy, logicalSolve(easy).answer]), false);
  assert.equal(requiresXWing([clues, unique.answer], () => true), null);
});

for (const orientation of ['row', 'column']) {
  const transpose = index => orientation === 'row' ? index : (index % 9) * 9 + Math.floor(index / 9);
  const region = index => orientation === 'row' ? index : index < 9 ? index + 9 : index - 9;
  const corners = [11, 16, 56, 61].map(transpose);
  const fins = [54, 55].map(transpose);
  const targets = [65, 74].map(transpose);
  const baseRegions = [1, 6].map(region);
  const coverRegions = [11, 16].map(region);
  const finBox = orientation === 'row' ? 24 : 20;

  function finnedFixture() {
    const masks = Array(81).fill(bits([6, 9]));
    for (const cell of [...corners, ...fins, ...targets, ...[2, 70, 79].map(transpose)]) masks[cell] |= bits([4]);
    return masks;
  }

  test(`Finned X-Wing (${orientation}) removes only the digit in the fin box and cover line`, () => {
    const masks = finnedFixture();
    const original = masks.slice();
    assert.deepEqual(convert(findLogicalStep(masks, 'finned x-wing')), {
      technique: 'finned x-wing', level: 'annoying', participatingCells: [...corners, ...fins],
      candidates: [4], regions: [...baseRegions, ...coverRegions, finBox],
      eliminations: targets.map(cell => ({cell, candidates: [4]})),
      finnedXWing: {orientation, corners, fins, finBox, finCover: coverRegions[0],
        plainBase: baseRegions[0], finnedBase: baseRegions[1], baseRegions, coverRegions},
    });
    assert.deepEqual(masks, original);
    masks[fins[0]] &= ~bits([4]);
    assert.deepEqual(convert(findLogicalStep(masks, 'finned x-wing')).finnedXWing.fins, [fins[1]]);
  });

  test(`Finned X-Wing (${orientation}) rejects sashimi, split fins, wrong box, and no safe targets`, () => {
    const misses = [
      masks => { masks[corners[2]] &= ~bits([4]); }, // Missing corner is sashimi.
      masks => { masks[transpose(62)] |= bits([4]); }, // Fins on both sides.
      masks => {
        for (const fin of fins) masks[fin] &= ~bits([4]);
        masks[transpose(58)] |= bits([4]); // Fin in neither cover box.
      },
      masks => { for (const cell of targets) masks[cell] &= ~bits([4]); },
      masks => { for (const cell of targets) masks[cell] = bits([4]); },
    ];
    for (const change of misses) {
      const masks = finnedFixture();
      change(masks);
      assert.equal(findLogicalStep(masks, 'finned x-wing'), undefined);
    }
  });
}
