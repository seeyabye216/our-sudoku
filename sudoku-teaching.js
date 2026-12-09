'use strict';

const SudokuTeaching = (() => {
  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const bit = digit => 1 << digit;
  const mask = values => values.reduce((result, digit) => result | bit(digit), 0);

  function unitsAt(index) {
    const row = Math.floor(index / 9);
    const column = index % 9;
    return [row, 9 + column, 18 + Math.floor(row / 3) * 3 + Math.floor(column / 3)];
  }

  function findXWing(entries, notes, technique = 'x-wing') {
    const permitted = entries.map((digit, cell) => {
      if (digit) return 0;
      const units = unitsAt(cell);
      const occupied = entries.filter((value, other) => value && unitsAt(other).some(unit => units.includes(unit)));
      return mask(digits.filter(value => !occupied.includes(value)));
    });
    const displayed = notes.map((marks, cell) => permitted[cell] & mask(marks));
    // Unmarked cells still count as possible positions. They cannot become visible corners or removals.
    const candidates = permitted.map((legal, cell) => notes[cell].length ? displayed[cell] : legal);
    const visible = wing => wing.source.every(cell => displayed[cell] & wing.mask) &&
      wing.cells.some(cell => displayed[cell] & wing.mask);
    const step = SudokuGenerator.findLogicalStep(candidates, technique, {
      acceptXWing: visible,
      acceptFinnedXWing: visible,
    });
    if (!step) return null;

    // Guard against mistakes in manually edited pencil marks before teaching a deduction.
    const proof = SudokuGenerator.search(entries, 2, {nodeLimit: 12000});
    if (proof.exhausted || proof.count !== 1 ||
        entries.some((digit, cell) => !digit && !(candidates[cell] & bit(Number(proof.answer[cell]))))) return null;

    return {...step, eliminations: step.eliminations.filter(({cell, candidates}) =>
      candidates.some(digit => displayed[cell] & bit(digit)))};
  }

  return {findXWing, unitsAt};
})();
