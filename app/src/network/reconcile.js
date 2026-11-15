import { assetReferences } from './protocol.js';
function configKey(config) {
  const normalized = { ...config, perspective: config.perspective || '3d' };
  return JSON.stringify(Object.keys(normalized).sort().map(key => [key, normalized[key]]));
}

export function createRoomReconciler({ state, refresh, persist, extensions, refreshCameraBlock, notify, initialLoad = false, onSceneReady = () => {} }) {
  let dirty = false, running = false, sceneId = initialLoad ? null : state.active.id;
  const loading = new Map();
  const visualKey = figure => JSON.stringify([figure.kind, figure.assetId, figure.appearance]);
  function loadFigure(figure, scene) {
    const key = visualKey(figure), token = {};
    const pending = loading.get(figure.id);
    if (pending?.key === key && pending.sceneId === scene.id) return;
    loading.set(figure.id, { key, sceneId: scene.id, token });
    const current = () => loading.get(figure.id)?.token === token && state.active.id === scene.id
      && state.active.figures.some(f => f.id === figure.id && visualKey(f) === key);
    Promise.resolve(state.view.addItem(figure)).then(() => {
      if (current() && state.view.entries.has(figure.id)) refresh();
    }).catch(error => {
      if (current()) notify(`Модель «${figure.name}»: ${error.message}`, true);
    }).finally(() => {
      if (loading.get(figure.id)?.token === token) loading.delete(figure.id);
    });
  }
  async function render() {
    if (running) return;
    running = true;
    try {
      while (dirty) {
        dirty = false;
        const scene = state.active;
        const configChanged = configKey(state.gridModal && state.gridBaseConfig ? state.gridBaseConfig : state.view.config) !== configKey(scene.config);
        // Ordinary position/metadata packets must never release a held pointer.
        // Only rebuilding the board or switching scenes requires an input pause.
        if (sceneId !== scene.id || configChanged) {
          state.networkLoading = true; refreshCameraBlock();
        }
        if (sceneId !== scene.id) {
          state.view.clearItems(); loading.clear();
          for (const container of state.view.models.modelTemplates.values()) container.dispose();
          state.view.models.modelTemplates.clear();
          extensions()?.changed('openScene');
        }
        if (configChanged || sceneId !== scene.id) {
          try { await state.view.configure(scene.config, true); }
          catch (error) {
            if (state.active.id !== scene.id) { dirty = true; continue; }
            throw error;
          }
        }
        if (state.active.id !== scene.id) { dirty = true; continue; }
        sceneId = scene.id;
        const ids = new Set(scene.figures.map(f => f.id));
        for (const id of [...state.view.entries.keys()]) if (!ids.has(id) && !state.draggingAsset) state.view.removeItem(id);
        for (const figure of scene.figures) {
          if (state.active.id !== scene.id) { dirty = true; break; }
          const entry = state.view.entries.get(figure.id);
          if (entry && entry.record.assetId === figure.assetId && entry.record.kind === figure.kind && JSON.stringify(entry.record.appearance) === JSON.stringify(figure.appearance)) {
            if (JSON.stringify(entry.record) !== JSON.stringify(figure)) state.view.updateItem(figure);
          } else {
            loadFigure(figure, scene);
          }
        }
        const refs = assetReferences(state.project);
        for (const [id, container] of state.view.models.modelTemplates) if (!refs.has(id)) { container.dispose(); state.view.models.modelTemplates.delete(id); }
        refresh(); extensions()?.sync(); extensions()?.changed(); extensions()?.selectionChanged();
        persist();
      }
    } catch (e) { notify('Ошибка синхронизации: ' + e.message, true); }
    finally {
      running = false; state.networkLoading = false; refreshCameraBlock(); onSceneReady();
      if (dirty) queueMicrotask(render);
    }
  }
  return project => {
    state.project = project; state.active = project.scenes.find(s => s.id === project.activeId);
    dirty = true; render();
  };
}
