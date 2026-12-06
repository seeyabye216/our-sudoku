'use strict';

const SudokuGenerator = (() => {
  const size = 9;
  const cellCount = 81;
  const allDigits = 0x3fe;
  const cells = Array.from({length: cellCount}, (_, index) => index);
  const digits = Array.from({length: size}, (_, index) => index + 1);
  const cellUnits = cells.map(index => {
    const row = Math.floor(index / size);
    const column = index % size;
    const box = Math.floor(row / 3) * 3 + Math.floor(column / 3);
    return [row, 9 + column, 18 + box];
  });
  const units = Array.from({length: 27}, (_, unit) => cells.filter(index => cellUnits[index].includes(unit)));
  const peers = cells.map(index =>
    [...new Set(cellUnits[index].flatMap(unit => units[unit]))].filter(other => other !== index));
  const bitCount = Array.from({length: allDigits + 1}, (_, mask) => {
    let count = 0;
    for (let bits = mask; bits; bits &= bits - 1) count++;
    return count;
  });

  function shuffle(values, random) {
    for (let index = values.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [values[index], values[other]] = [values[other], values[index]];
    }
    return values;
  }

  // An exhausted search never establishes uniqueness, even if it found one answer.
  function search(grid, limit = 1, {random, nodeLimit = Infinity, expired = () => false} = {}) {
    const working = [...grid];
    const used = Array(27).fill(0);
    let count = 0;
    let answer;
    let visited = 0;
    let exhausted = false;
    if (working.length !== cellCount) return {count, answer, exhausted};
    for (const index of cells) {
      const digit = working[index];
      if (!Number.isInteger(digit) || digit < 0 || digit > 9) return {count, answer, exhausted};
      if (!digit) continue;
      const bit = 1 << digit;
      if (cellUnits[index].some(unit => used[unit] & bit)) return {count, answer, exhausted};
      for (const unit of cellUnits[index]) used[unit] |= bit;
    }

    function visit() {
      if (++visited > nodeLimit || (visited % 64 === 1 && expired())) {
        exhausted = true;
        return;
      }
      let target = -1;
      let options = 0;
      let fewest = 10;
      for (const index of cells) {
        if (working[index]) continue;
        const [row, column, box] = cellUnits[index];
        const mask = allDigits & ~(used[row] | used[column] | used[box]);
        if (!mask) return;
        if (bitCount[mask] < fewest) {
          target = index;
          options = mask;
          fewest = bitCount[mask];
          if (fewest === 1) break;
        }
      }
      if (target === -1) {
        count++;
        answer ??= working.join('');
        return;
      }
      const candidates = digits.filter(digit => options & (1 << digit));
      if (random) shuffle(candidates, random);
      for (const digit of candidates) {
        const bit = 1 << digit;
        working[target] = digit;
        for (const unit of cellUnits[target]) used[unit] |= bit;
        visit();
        for (const unit of cellUnits[target]) used[unit] &= ~bit;
        working[target] = 0;
        if (count >= limit || exhausted) return;
      }
    }

    visit();
    return {count, answer, exhausted};
  }

  function nakedSingle(candidates) {
    const cell = candidates.findIndex(mask => bitCount[mask] === 1);
    if (cell >= 0) return {cell, digit: Math.log2(candidates[cell])};
  }

  function hiddenSingle(candidates) {
    for (const [unit, indices] of units.entries()) {
      for (const digit of digits) {
        const places = indices.filter(index => candidates[index] & (1 << digit));
        if (places.length === 1) return {cell: places[0], digit, unit};
      }
    }
  }

  function lockedCandidates(candidates) {
    for (const [unit, indices] of units.entries()) {
      for (const digit of digits) {
        const mask = 1 << digit;
        const source = indices.filter(index => candidates[index] & mask);
        if (source.length < 2) continue;
        for (const target of cellUnits[source[0]]) {
          if (target === unit || !source.every(index => cellUnits[index].includes(target))) continue;
          const cells = units[target].filter(index => !cellUnits[index].includes(unit) && candidates[index] & mask);
          if (cells.length) return {cells, mask, source, unit, target};
        }
      }
    }
  }

  function nakedPair(candidates) {
    for (const [unit, indices] of units.entries()) {
      for (const index of indices) {
        const mask = candidates[index];
        if (bitCount[mask] !== 2) continue;
        const source = indices.filter(other => candidates[other] === mask);
        if (source.length !== 2) continue;
        const cells = indices.filter(other => !source.includes(other) && candidates[other] & mask);
        if (cells.length) return {cells, mask, source, unit};
      }
    }
  }

  function* subsets(values, count, from = 0, prefix = []) {
    if (!count) {
      yield prefix;
      return;
    }
    for (let i = from; i <= values.length - count; i++) {
      yield* subsets(values, count - 1, i + 1, [...prefix, values[i]]);
    }
  }

  function nakedTriple(candidates) {
    for (const [unit, indices] of units.entries()) {
      const eligible = indices.filter(index => bitCount[candidates[index]] >= 2 && bitCount[candidates[index]] <= 3);
      for (const source of subsets(eligible, 3)) {
        const mask = candidates[source[0]] | candidates[source[1]] | candidates[source[2]];
        if (bitCount[mask] !== 3) continue;
        const cells = indices.filter(index => !source.includes(index) && (candidates[index] & mask));
        if (cells.length && cells.every(index => candidates[index] & ~mask)) return {cells, mask, source, unit};
      }
    }
  }

  function hiddenSubset(candidates, count) {
    for (const [unit, indices] of units.entries()) {
      const positions = Array(10).fill(0);
      for (const [offset, index] of indices.entries()) {
        for (let bits = candidates[index]; bits; bits &= bits - 1) {
          positions[Math.log2(bits & -bits)] |= 1 << (offset + 1);
        }
      }
      const eligible = digits.filter(digit => bitCount[positions[digit]] >= 2 && bitCount[positions[digit]] <= count);
      for (const relevant of subsets(eligible, count)) {
        let locations = 0;
        let keep = 0;
        for (const digit of relevant) {
          locations |= positions[digit];
          keep |= 1 << digit;
        }
        if (bitCount[locations] !== count) continue;
        const source = indices.filter((_, offset) => locations & (1 << (offset + 1)));
        const mask = allDigits & ~keep;
        const cells = source.filter(index => candidates[index] & mask);
        if (cells.length) return {cells, mask, source, unit, keep};
      }
    }
  }

  function remotePairs(candidates) {
    const groups = new Map();
    for (const index of cells) {
      const mask = candidates[index];
      if (bitCount[mask] !== 2) continue;
      if (!groups.has(mask)) groups.set(mask, []);
      groups.get(mask).push(index);
    }
    for (const [mask, group] of groups) {
      if (group.length < 4) continue;
      const neighbors = new Map(group.map(index => [index, group.filter(other => peers[index].includes(other))]));
      for (const start of group) {
        const paths = new Map([[start, [start]]]);
        const queue = [start];
        let bipartite = true;
        for (const index of queue) {
          const path = paths.get(index);
          for (const other of neighbors.get(index)) {
            if (!paths.has(other)) {
              paths.set(other, [...path, other]);
              queue.push(other);
            } else if (paths.get(other).length % 2 === path.length % 2) {
              bipartite = false;
            }
          }
        }
        if (!bipartite) continue;
        for (const [end, chain] of paths) {
          if (chain.length < 4 || chain.length % 2 !== 0) continue;
          const targets = peers[start].filter(index =>
            !chain.includes(index) && peers[end].includes(index) &&
            (candidates[index] & mask) && (candidates[index] & ~mask));
          if (targets.length) {
            const connections = chain.slice(1).map((cell, index) => {
              const from = chain[index];
              return {from, to: cell, regions: cellUnits[from].filter(unit => cellUnits[cell].includes(unit))};
            });
            return {cells: targets, mask, source: chain, connections};
          }
        }
      }
    }
  }

  function xWing(candidates, {acceptXWing} = {}) {
    for (const orientation of ['row', 'column']) {
      const rowBased = orientation === 'row';
      const bases = rowBased ? units.slice(0, 9) : units.slice(9, 18);
      const baseUnit = line => rowBased ? line : line + 9;
      const coverUnit = line => rowBased ? line + 9 : line;
      for (const digit of digits) {
        const mask = 1 << digit;
        const matching = new Map();
        for (const [line, indices] of bases.entries()) {
          const offsets = [];
          for (let i = 0; i < 9; i++) if (candidates[indices[i]] & mask) offsets.push(i);
          if (offsets.length !== 2) continue;
          const key = offsets[0] * 9 + offsets[1];
          if (!matching.has(key)) matching.set(key, []);
          matching.get(key).push(line);
        }
        for (const [key, lines] of matching) {
          if (lines.length !== 2) continue;
          const offsets = [Math.floor(key / 9), key % 9];
          const baseRegions = lines.map(baseUnit);
          const coverRegions = offsets.map(coverUnit);
          const corners = lines.flatMap(line => offsets.map(offset => bases[line][offset]));
          const targets = coverRegions.flatMap(unit => units[unit].filter(index =>
            !corners.includes(index) && (candidates[index] & mask)));
          if (targets.length && targets.every(index => candidates[index] & ~mask)) {
            const wing = {cells: targets, mask, source: corners, orientation, baseRegions, coverRegions};
            if (!acceptXWing || acceptXWing(wing)) return wing;
          }
        }
      }
    }
  }

  function bugPlusOne(candidates, {grid, uniqueAnswer}) {
    if (!grid) return;
    let exceptional = -1;
    for (const index of cells) {
      if (grid[index]) {
        if (candidates[index]) return;
        continue;
      }
      const count = bitCount[candidates[index]];
      if (count === 2) continue;
      if (count !== 3 || exceptional !== -1) return;
      exceptional = index;
    }
    if (exceptional < 0) return;
    const places = units.map(indices => {
      const counts = Array(10).fill(0);
      let placed = 0;
      for (const index of indices) {
        if (grid[index]) placed |= 1 << grid[index];
        for (let bits = candidates[index]; bits; bits &= bits - 1) {
          counts[Math.log2(bits & -bits)]++;
        }
      }
      return {counts, placed};
    });
    const regions = cellUnits[exceptional];
    const digit = digits.find(value => (candidates[exceptional] & (1 << value)) &&
      regions.every(unit => places[unit].counts[value] === 3));
    if (!digit) return;
    // After removing the extra candidate, every missing digit must occur twice in every unit.
    for (const [unit, {counts, placed}] of places.entries()) {
      for (const value of digits) {
        const extra = value === digit && regions.includes(unit) ? 1 : 0;
        if (counts[value] - extra !== (placed & (1 << value) ? 0 : 2)) return;
      }
    }
    const answer = uniqueAnswer();
    if (!answer || Number(answer[exceptional]) !== digit ||
        cells.some(index => grid[index] ? grid[index] !== Number(answer[index]) :
          !(candidates[index] & (1 << Number(answer[index]))))) return;
    return {cell: exceptional, digit, source: cells.filter(index => candidates[index]), keep: candidates[exceptional]};
  }

  function lookupUniqueAnswer(clues, expired) {
    let checked = false;
    let answer;
    return () => {
      if (!checked) {
        const result = search(clues, 2, {nodeLimit: 12000, expired});
        if (!result.exhausted && result.count === 1) answer = result.answer;
        checked = true;
      }
      return answer;
    };
  }

  const techniques = [
    {name: 'naked single', level: 'easy', find: nakedSingle},
    {name: 'hidden single', level: 'moderate', find: hiddenSingle},
    {name: 'locked candidates', level: 'difficult', find: lockedCandidates},
    {name: 'naked pair', level: 'difficult', find: nakedPair},
    {name: 'hidden pair', level: 'difficult', find: candidates => hiddenSubset(candidates, 2)},
    {name: 'naked triple', level: 'difficult', find: nakedTriple},
    {name: 'hidden triple', level: 'difficult', find: candidates => hiddenSubset(candidates, 3)},
    {name: 'remote pairs', level: 'difficult', find: remotePairs},
    {name: 'x-wing', level: 'difficult', find: xWing},
    {name: 'bug+1', level: 'difficult', find: bugPlusOne},
  ];
  const levels = ['easy', 'moderate', 'difficult'];

  function nextStep(candidates, enabled, context) {
    for (const technique of enabled) {
      const action = technique.find(candidates, context);
      if (action) return {...action, technique: technique.name, level: technique.level};
    }
  }

  function describeStep(step, masks) {
    const placement = 'digit' in step;
    const mask = placement ? 1 << step.digit : step.mask;
    const affected = placement ? [...peers[step.cell], step.cell] : step.cells;
    const removalMask = cell => placement && cell === step.cell ? allDigits & ~mask : mask;
    let regions;
    if (placement) regions = cellUnits[step.cell].slice();
    else if (step.connections) regions = [...new Set(step.connections.flatMap(link => link.regions))];
    else if (step.orientation) regions = [...step.baseRegions, ...step.coverRegions];
    else regions = [step.unit, ...(step.target === undefined ? [] : [step.target])];
    return {
      technique: step.technique,
      level: step.level,
      participatingCells: step.source ?? [step.cell],
      candidates: digits.filter(digit => (step.keep ?? mask) & (1 << digit)),
      // Units 0–8 are rows, 9–17 columns, and 18–26 boxes; indices are zero-based.
      regions,
      eliminations: affected.filter(cell => masks[cell] & removalMask(cell))
        .map(cell => ({cell, candidates: digits.filter(digit => (masks[cell] & removalMask(cell)) & (1 << digit))})),
      ...(placement ? {placement: {cell: step.cell, digit: step.digit}} : {}),
      ...(step.connections ? {connections: step.connections} : {}),
      ...(step.orientation ? {xWing: {
        orientation: step.orientation, corners: step.source,
        baseRegions: step.baseRegions, coverRegions: step.coverRegions,
      }} : {}),
    };
  }

  function findLogicalStep(masks, techniqueName, {grid, clues = grid, acceptXWing} = {}) {
    const enabled = techniques.filter(technique => !techniqueName || technique.name === techniqueName);
    const context = {grid, acceptXWing, uniqueAnswer: lookupUniqueAnswer(clues ? Array.from(clues, Number) : [], () => false)};
    const step = nextStep(masks, enabled, context);
    if (step) return describeStep(step, masks);
  }

  function logicalSolve(clues, {recordSteps = true, techniqueNames, expired = () => false} = {}) {
    const grid = Array.from(clues, Number);
    if (grid.length !== cellCount || grid.some((digit, index) =>
      !Number.isInteger(digit) || digit < 0 || digit > 9 ||
      (digit && peers[index].some(peer => grid[peer] === digit)))) return {solved: false, steps: []};
    const candidates = grid.map((digit, index) => {
      if (digit) return 0;
      let mask = allDigits;
      for (const peer of peers[index]) mask &= ~(1 << grid[peer]);
      return mask;
    });
    let level = 'easy';
    const steps = [];
    const context = {grid, uniqueAnswer: lookupUniqueAnswer(grid.slice(), expired)};
    const enabled = techniqueNames ? techniques.filter(technique => techniqueNames.includes(technique.name)) : techniques;
    while (grid.includes(0)) {
      if (expired() || grid.some((digit, index) => !digit && !candidates[index])) return {solved: false, steps};
      const step = nextStep(candidates, enabled, context);
      if (!step) return {solved: false, steps};
      if (recordSteps) steps.push(describeStep(step, candidates));
      if (levels.indexOf(step.level) > levels.indexOf(level)) level = step.level;
      if ('digit' in step) {
        grid[step.cell] = step.digit;
        candidates[step.cell] = 0;
        for (const peer of peers[step.cell]) candidates[peer] &= ~(1 << step.digit);
      } else {
        for (const index of step.cells) candidates[index] &= ~step.mask;
      }
    }
    return {solved: true, answer: grid.join(''), level, steps};
  }

  // Clue ranges narrow the search. Acceptance depends on the strongest logical technique.
  const clueRanges = {easy: [33, 40], moderate: [26, 35], difficult: [23, 32]};
  const maxAttempts = 18;

  function generate(level, seen, {random = Math.random, attempts = maxAttempts, expired = () => false} = {}) {
    if (!Object.hasOwn(clueRanges, level)) return null;
    const [minClues, maxClues] = clueRanges[level];
    const nodeLimit = 12000;
    for (let attempt = 0; attempt < attempts && !expired(); attempt++) {
      const {answer} = search(Array(cellCount).fill(0), 1, {random, nodeLimit, expired});
      if (!answer) continue;
      const grid = Array.from(answer, Number);
      let clueCount = cellCount;
      for (const index of shuffle([...cells], random)) {
        if (expired()) return null;
        const digit = grid[index];
        grid[index] = 0;
        const result = search(grid, 2, {nodeLimit, expired});
        if (result.exhausted || result.count !== 1) {
          grid[index] = digit;
          continue;
        }
        if (--clueCount > maxClues) continue;
        const clues = grid.join('');
        if (!seen.has(clues)) {
          const rating = logicalSolve(clues, {recordSteps: false, expired});
          if (rating.solved && rating.level === level && rating.answer === answer) return [clues, answer];
        }
        if (clueCount === minClues) break;
      }
    }
    return null;
  }

  const withoutXWing = techniques.map(technique => technique.name).filter(name => name !== 'x-wing');

  function requiresXWing([clues, answer], expired = () => false) {
    const full = logicalSolve(clues, {expired});
    if (!full.solved || full.answer !== answer || expired()) return null;
    if (!full.steps.some(step => step.technique === 'x-wing')) return false;
    const alternate = logicalSolve(clues, {recordSteps: false, techniqueNames: withoutXWing, expired});
    return expired() ? null : !alternate.solved;
  }

  return {search, logicalSolve, findLogicalStep, generate, requiresXWing, maxAttempts, levels: Object.freeze([...levels]), validationVersion: 3};
})();
