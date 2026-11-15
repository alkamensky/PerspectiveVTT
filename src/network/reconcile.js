import { assetReferences } from './protocol.js';
function configKey(config) {
  const normalized = { ...config, perspective: config.perspective || '3d' };
  return JSON.stringify(Object.keys(normalized).sort().map(key => [key, normalized[key]]));
}

export function createRoomReconciler({ state, refresh, persist, extensions, refreshCameraBlock, notify }) {
  let dirty = false, running = false, sceneId = state.active.id;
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
          state.view.clearItems(); sceneId = scene.id;
          for (const container of state.view.models.modelTemplates.values()) container.dispose();
          state.view.models.modelTemplates.clear();
          extensions()?.changed('openScene');
        }
        if (configChanged) await state.view.configure(scene.config, true);
        const ids = new Set(scene.figures.map(f => f.id));
        for (const id of [...state.view.entries.keys()]) if (!ids.has(id) && !state.draggingAsset) state.view.removeItem(id);
        for (const figure of scene.figures) {
          if (state.active.id !== scene.id) { dirty = true; break; }
          const entry = state.view.entries.get(figure.id);
          if (entry && entry.record.assetId === figure.assetId && entry.record.kind === figure.kind && JSON.stringify(entry.record.appearance) === JSON.stringify(figure.appearance)) {
            if (JSON.stringify(entry.record) !== JSON.stringify(figure)) state.view.updateItem(figure);
          } else {
            try { await state.view.addItem(figure); }
            catch (error) { notify(`Модель «${figure.name}»: ${error.message}`, true); }
          }
        }
        const refs = assetReferences(state.project);
        for (const [id, container] of state.view.models.modelTemplates) if (!refs.has(id)) { container.dispose(); state.view.models.modelTemplates.delete(id); }
        refresh(); extensions()?.sync(); extensions()?.changed(); extensions()?.selectionChanged();
        persist();
      }
    } catch (e) { notify('Ошибка синхронизации: ' + e.message, true); }
    finally { running = false; state.networkLoading = false; refreshCameraBlock(); }
  }
  return project => {
    state.project = project; state.active = project.scenes.find(s => s.id === project.activeId);
    dirty = true; render();
  };
}
