'use strict';

const SudokuReserve = (() => {
  const capacity = 5;
  const attemptLimit = 72;
  const batchSize = 4;
  const pause = 120;
  const cooldown = 60_000;
  const gridPattern = /^[0-9]{81}$/;
  const answerPattern = /^[1-9]{81}$/;

  function openStore(idb, version) {
    return new Promise((resolve, reject) => {
      const request = idb.open('our-sudoku-reserve', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('puzzles', {keyPath: 'clues'}).createIndex('level', 'level');
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Puzzle storage is blocked'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();

        function transaction(mode, work) {
          return new Promise((resolve, reject) => {
            const tx = db.transaction('puzzles', mode);
            let result;
            tx.oncomplete = () => resolve(result);
            tx.onabort = () => reject(tx.error);
            work(tx.objectStore('puzzles'), value => { result = value; });
          });
        }

        const valid = item => item.version === version && gridPattern.test(item.clues) &&
          answerPattern.test(item.answer);

        resolve({
          initialize(excluded) {
            return transaction('readwrite', store => {
              for (const clues of excluded) store.put({clues});
              const request = store.index('level').openCursor();
              request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                if (!valid(cursor.value)) cursor.delete();
                cursor.continue();
              };
            });
          },
          list() {
            return transaction('readonly', (store, done) => {
              const request = store.index('level').getAll();
              request.onsuccess = () => done(request.result.filter(valid));
            });
          },
          add(item, returning = false) {
            return transaction('readwrite', (store, done) => {
              const lookup = store.get(item.clues);
              lookup.onsuccess = () => {
                if (!valid(item) || (!returning && lookup.result)) return done(false);
                const count = store.index('level').count(item.level);
                count.onsuccess = () => {
                  if (count.result >= capacity) return done(false);
                  store.put(item);
                  done(true);
                };
              };
            });
          },
          claim(level, current) {
            return transaction('readwrite', (store, done) => {
              const request = store.index('level').openCursor(level);
              request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor || !current()) return;
                if (!valid(cursor.value)) {
                  cursor.delete();
                  cursor.continue();
                  return;
                }
                const item = cursor.value;
                cursor.update({clues: item.clues});
                done(item);
              };
            });
          },
        });
      };
    });
  }

  function workerBatches(version) {
    let worker;
    return ({level, seen, attempts}) => new Promise((resolve, reject) => {
      worker ??= new Worker('./sudoku-worker.js');
      const finish = (callback, value) => {
        clearTimeout(timeout);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        if (callback === reject) {
          worker.terminate();
          worker = undefined;
        }
        callback(value);
      };
      const timeout = setTimeout(() => finish(reject, new Error('Puzzle worker timed out')), 5000);
      worker.onmessage = event => {
        if (event.data?.version !== version) {
          finish(reject, new Error('Puzzle worker validation version does not match'));
        } else {
          finish(resolve, event.data);
        }
      };
      worker.onerror = () => finish(reject, new Error('Puzzle worker could not run'));
      worker.onmessageerror = () => finish(reject, new Error('Puzzle worker returned an unreadable result'));
      try {
        worker.postMessage({level, seen, attempts});
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  function create({levels, version, excluded, visible, store, runBatch = workerBatches(version),
                   now = Date.now, schedule = setTimeout, cancel = clearTimeout}) {
    const blocked = new Set(excluded);
    const attempted = new Map();
    const retryAt = new Map();
    let pending;
    let timer;
    let busy = false;

    function finish(request, outcome) {
      if (pending === request) pending = undefined;
      request?.resolve(outcome);
    }

    function wake(delay = 0) {
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      if (busy || !visible()) return;
      timer = schedule(() => {
        timer = undefined;
        void pump();
      }, delay);
    }

    async function pump() {
      busy = true;
      let next;
      try {
        const db = await store;
        if (!visible()) return;
        const request = pending;
        if (request && !request.current()) finish(request, 'cancelled');
        if (pending) {
          const requested = pending;
          const item = await db.claim(requested.level, () => pending === requested && visible() && requested.current());
          if (item) {
            if (pending === requested && requested.current() && visible() && requested.accept([item.clues, item.answer])) {
              blocked.add(item.clues);
              finish(requested, 'ready');
            } else {
              await db.add(item, true);
              if (visible() || pending !== requested || !requested.current()) {
                finish(requested, requested.current() ? 'unavailable' : 'cancelled');
              }
            }
          }
        }
        if (!visible()) return;

        const queued = await db.list();
        const deficits = levels.filter(level => queued.filter(item => item.level === level).length < capacity);
        for (const level of levels) {
          if (!deficits.includes(level)) attempted.delete(level);
        }
        const time = now();
        if (pending && (retryAt.get(pending.level) ?? 0) > time) finish(pending, 'exhausted');
        const preferred = pending?.level;
        const levelsToFill = preferred ? [preferred, ...deficits.filter(level => level !== preferred)] : deficits;
        const level = levelsToFill.find(candidate => deficits.includes(candidate) && (retryAt.get(candidate) ?? 0) <= time);
        if (!level) {
          const retry = Math.min(...deficits.map(candidate => retryAt.get(candidate) ?? time));
          if (deficits.length) next = Math.max(pause, retry - time);
          else if (pending) next = pause;
          return;
        }
        if (!visible()) return;
        const used = attempted.get(level) ?? 0;
        const attempts = Math.min(batchSize, attemptLimit - used);
        const seen = [...blocked, ...queued.map(item => item.clues)];
        const result = await runBatch({level, seen, attempts});
        if (!Number.isInteger(result.used) || result.used < 1 || result.used > attempts) throw new Error('Invalid worker attempt count');
        const total = used + result.used;
        let accepted = false;
        if (result.record) {
          const [clues, answer] = result.record;
          if (!blocked.has(clues)) accepted = await db.add({clues, answer, level, version});
        }
        if (total === attemptLimit) {
          retryAt.set(level, now() + cooldown);
          attempted.delete(level);
          if (!accepted && pending?.level === level) finish(pending, 'exhausted');
        } else {
          attempted.set(level, total);
        }
        next = pause;
      } catch (error) {
        finish(pending, 'unavailable');
      } finally {
        busy = false;
        if (next !== undefined || pending) wake(next ?? 0);
      }
    }

    return {
      wake,
      request(level, current, accept) {
        return new Promise(resolve => {
          if (pending) finish(pending, 'cancelled');
          pending = {level, current, accept, resolve};
          wake();
        });
      },
    };
  }

  return {openStore, create, capacity, attemptLimit};
})();
