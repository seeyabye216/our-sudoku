'use strict';

importScripts('./sudoku-generator.js');

self.onmessage = ({data: {level, seen, attempts, targetXWing, annoyingTarget}}) => {
  const start = performance.now();
  const expired = () => performance.now() - start >= 100;
  const excluded = new Set(seen);
  let used = 0;
  let record = null;
  let xWingRequired = null;
  let fallback = null;
  let annoyingCategory;
  while (used < Math.min(attempts, 4) && (used === 0 || !expired()) && !record) {
    used++;
    const candidate = SudokuGenerator.generate(level, excluded, {attempts: 1, expired,
      annoyingTarget, reportCategory: level === 'annoying'});
    if (level === 'annoying' && candidate) {
      const [clues, answer, category] = candidate;
      if (!annoyingTarget || category === annoyingTarget) {
        record = [clues, answer];
        annoyingCategory = category;
      } else {
        fallback ??= {record: [clues, answer], annoyingValidated: true, annoyingCategory: category};
        excluded.add(clues);
      }
      continue;
    }
    if (!candidate) continue;
    const required = level === 'difficult' ? SudokuGenerator.requiresXWing(candidate, expired) : null;
    if (!targetXWing || required === true) {
      record = candidate;
      xWingRequired = required;
    } else {
      fallback ??= {record: candidate, xWingRequired: required};
      excluded.add(candidate[0]);
    }
  }
  self.postMessage({record, xWingRequired, fallback, used, version: SudokuGenerator.validationVersion,
    ...(level === 'annoying' && record ? {annoyingValidated: true, annoyingCategory} : {}),
  });
};
