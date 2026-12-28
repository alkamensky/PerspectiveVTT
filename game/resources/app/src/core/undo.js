// The same small inverse records are used by the local GM and by the room server.
// A client never supplies the old value, an actor ID, or a replacement project.
const fields = ['position', 'rotation', 'scale', 'elevation', 'name', 'label', 'base', 'modelSize', 'mapSize', 'visible', 'locked'];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const conflict = 'Объект уже изменён или недоступен. Чужие изменения сохранены.';
export const emptyHistory = 'На этой сцене пока нечего отменять.';

export class TableHistory {
  stacks = new Map();

  push(actor, entry) {
    const stack = this.stacks.get(actor) || [];
    stack.push(entry);
    if (stack.length > 64) stack.shift();
    this.stacks.set(actor, stack);
  }

  // A single drag can span many acknowledged operations. Keep its first
  // position and its last position, including a final snap to the grid.
  figure(actor, sceneId, step, before, after, index) {
    if (!before && !after) return;
    const id = (after || before).id;
    const structural = !before || !after;
    const keys = structural ? [] : fields.filter(k => !equal(before[k], after[k]));
    if (!structural && !keys.length && equal(before, after)) return;
    for (const [other, stack] of this.stacks) {
      if (other === actor) continue;
      for (const prior of stack) {
        if (prior.kind !== 'figure' || prior.sceneId !== sceneId || prior.id !== id) continue;
        if (structural || !prior.keys || keys.some(k => prior.keys.includes(k) || k === 'visible' || k === 'locked')) prior.stale = true;
      }
    }
    if (structural) {
      this.push(actor, { kind: 'figure', sceneId, id, index, before: structuredClone(before), after: structuredClone(after) });
      return;
    }
    if (!keys.length) return;
    const stack = this.stacks.get(actor);
    let entry = stack?.at(-1);
    if (step == null || !entry?.keys || entry.step !== step || entry.sceneId !== sceneId || entry.id !== id || entry.stale) {
      entry = { kind: 'figure', sceneId, step, id, keys: [], before: {}, after: {} };
      this.push(actor, entry);
    }
    for (const k of keys) {
      if (!entry.keys.includes(k)) {
        entry.keys.push(k);
        entry.before[k] = structuredClone(before[k]);
      }
      entry.after[k] = structuredClone(after[k]);
    }
    entry.keys = entry.keys.filter(k => !equal(entry.before[k], entry.after[k]));
    if (!entry.keys.length) this.stacks.get(actor).pop();
  }

  latest(actor, sceneId) {
    return this.stacks.get(actor)?.findLast(e => e.sceneId === sceneId);
  }
  forget(actor, entry) {
    const stack = this.stacks.get(actor);
    const i = stack?.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
  }
  prune(scenes) {
    for (const [actor, stack] of this.stacks) this.stacks.set(actor, stack.filter(e => scenes.some(s => s.id === e.sceneId)));
  }
}

// Only replace fields changed by this action. Unrelated later edits survive.
export function undoFigure(entry, figures) {
  const index = figures.findIndex(f => f.id === entry.id);
  const current = figures[index], result = figures.slice();
  if (entry.stale) return null;
  if (!entry.keys) {
    if (entry.before) {
      if (current || figures.length >= 1000) return null;
      result.splice(entry.index, 0, structuredClone(entry.before));
    } else {
      if (!equal(current, entry.after)) return null;
      result.splice(index, 1);
    }
  } else {
    if (!current || entry.keys.some(k => !equal(current[k], entry.after[k]))) return null;
    if (current.locked && entry.keys.includes('position') && !entry.keys.includes('locked')) return null;
    const restored = { ...current };
    for (const k of entry.keys) {
      if (entry.before[k] === undefined) delete restored[k];
      else restored[k] = structuredClone(entry.before[k]);
    }
    result[index] = restored;
  }
  return result;
}

export function erasedItems(marks, ids) {
  const items = [];
  marks.forEach((mark, index) => { if (ids.has(mark.id)) items.push({ mark, index }); });
  return items;
}

export function restoreMarks(marks, items) {
  const restored = marks.slice();
  for (const { mark, index } of items) restored.splice(index, 0, mark);
  return restored;
}
