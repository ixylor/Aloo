/** Undo and redo with a fixed limit on steps and on memory. Each step says how many bytes it
 * holds; the oldest steps are forgotten first. A step bigger than the whole limit cannot be
 * undone and is not kept. */
export interface HistoryStep { bytes: number }

export function createHistory<T extends HistoryStep>({ steps = 30, bytes = 64 * 1024 * 1024 } = {}) {
  const done: T[] = [];
  const undone: T[] = [];

  function total(list: T[]) {
    return list.reduce((sum, step) => sum + step.bytes, 0);
  }

  return {
    push(step: T) {
      undone.length = 0;
      done.push(step);
      while (done.length && (done.length > steps || total(done) > bytes)) done.shift();
    },
    /** Takes the last step off for undoing; it moves to the redo list. */
    undo(): T | undefined {
      const step = done.pop();
      if (step) undone.push(step);
      return step;
    },
    redo(): T | undefined {
      const step = undone.pop();
      if (step) done.push(step);
      return step;
    },
    clear() {
      done.length = 0;
      undone.length = 0;
    },
    get canUndo() { return done.length > 0; },
    get canRedo() { return undone.length > 0; },
    get bytes() { return total(done) + total(undone); },
  };
}
