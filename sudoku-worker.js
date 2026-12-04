'use strict';

importScripts('./sudoku-generator.js');

self.onmessage = ({data: {level, seen, attempts}}) => {
  const start = performance.now();
  const expired = () => performance.now() - start >= 100;
  const excluded = new Set(seen);
  let used = 0;
  let record = null;
  while (used < Math.min(attempts, 4) && (used === 0 || !expired()) && !record) {
    used++;
    record = SudokuGenerator.generate(level, excluded, {attempts: 1, expired});
  }
  self.postMessage({record, used, version: SudokuGenerator.validationVersion});
};
