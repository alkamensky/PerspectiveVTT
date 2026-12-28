// The only writer of persistent scene/figure data. No DOM, storage or Babylon dependency.
import { snapFigureToGrid } from './figureSnap.js';
export function createCommands(state, onChange = () => {}) {
  function figure(id) { return state.active?.figures.find(item => item.id === id) || null; }
  const commands = {
    figure,
    snapFigure(id) {
      const record = figure(id);
      if (record && !record.locked && state.active.config.snap) record.position = snapFigureToGrid(state.active.config, record, record.position);
      return record;
    },
    openScene(id) {
      const scene = state.project.scenes.find(item => item.id === id);
      if (!scene) return null;
      state.active = scene;
      state.project.activeId = id;
      return scene;
    },
    addScene(scene) { state.project.scenes.push(scene); return scene; },
    removeScene(id) {
      if (state.project.scenes.length < 2) return false;
      state.project.scenes = state.project.scenes.filter(scene => scene.id !== id);
      delete state.project.libraryMembership?.scenes?.[id];
      return true;
    },
    updateScene(patch) {
      if (!state.active) return null;
      Object.assign(state.active, patch);
      if (patch.config) state.active.config = { ...patch.config };
      return state.active;
    },
    updateConfig(patch) {
      if (!state.active) return null;
      Object.assign(state.active.config, patch);
      return state.active.config;
    },
    addFigure(record) {
      if (!state.active) return null;
      const copy = structuredClone(record);
      state.active.figures.push(copy);
      return copy;
    },
    updateFigure(id, patch) {
      const record = figure(id);
      if (!record) return null;
      if (record.locked && patch.position && patch.locked !== false) return record;
      Object.assign(record, patch);
      if (patch.position) record.position = { ...patch.position };
      if (patch.base) record.base = structuredClone(patch.base);
      if (patch.modelSize) record.modelSize = { ...patch.modelSize };
      return record;
    },
    removeFigure(id) {
      if (!figure(id)) return false;
      state.active.figures = state.active.figures.filter(item => item.id !== id);
      return true;
    }
  };
  for (const key of Object.keys(commands)) if (key !== 'figure') {
    const command = commands[key];
    commands[key] = (...args) => {
      const local = !state.roomSession && state.localHistory && state.active && key.endsWith('Figure');
      const id = key === 'addFigure' ? args[0]?.id : args[0];
      const record = local && figure(id);
      // Commands replace nested values instead of mutating them in place.
      const before = record ? { ...record } : null;
      const index = record && key === 'removeFigure' ? state.active.figures.indexOf(record) : -1;
      const result = command(...args);
      if (local) state.localHistory.figure('local', state.active.id, state.tableStep, before, figure(id), index);
      onChange(key, result, args[1]);
      return result;
    };
  }
  return commands;
}
