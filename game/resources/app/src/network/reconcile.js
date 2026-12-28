import { assetReferences } from './protocol.js';
import { DEFAULT_CONFIG } from '../core/project.js';
function configKey(config) {
  const normalized = { ...DEFAULT_CONFIG, ...config };
  // This flag has a live renderer update. Rebuilding the board resets remote cameras.
  delete normalized.showGrid;
  return JSON.stringify(Object.keys(normalized).sort().map(key => [key, normalized[key]]));
}

export function createRoomReconciler({ state, refresh, persist, extensions, refreshCameraBlock, notify }) {
  let dirty = false, running = false, refreshAll = false;
  state.view.sceneId = state.active.id;
  async function render() {
    if (running) return;
    running = true;
    try {
      while (dirty) {
        dirty = false;
        const scene = state.active;
        const switched = state.view.sceneId !== scene.id;
        const configChanged = configKey(state.gridModal && state.gridBaseConfig ? state.gridBaseConfig : state.view.config) !== configKey(scene.config);
        // Ordinary position/metadata packets must never release a held pointer.
        // Only rebuilding the board or switching scenes requires an input pause.
        if (switched || configChanged) {
          state.networkLoading = true; refreshCameraBlock();
        }
        if (switched) {
          state.view.clearItems(); state.view.sceneId = scene.id;
          extensions()?.changed('openScene');
        }
        if (switched || configChanged) await state.view.configure(scene.config, true, false);
        else if ((state.view.config.showGrid !== false) !== (scene.config.showGrid !== false)) {
          state.view.setGridVisible(scene.config.showGrid !== false);
        }
        if (scene !== state.active) { dirty = true; continue; }
        const ids = new Set(scene.figures.map(f => f.id));
        for (const id of [...state.view.entries.keys()]) if (!ids.has(id) && !state.draggingAsset) state.view.removeItem(id);
        for (const figure of scene.figures) {
          if (state.active.id !== scene.id) { dirty = true; break; }
          const entry = state.view.entries.get(figure.id);
          if (entry && entry.record.assetId === figure.assetId && entry.record.kind === figure.kind && JSON.stringify(entry.record.appearance) === JSON.stringify(figure.appearance)) {
            if (JSON.stringify(entry.record) !== JSON.stringify(figure)) state.view.updateItem(figure);
          } else {
            // addItem registers its entry synchronously. New packets can move
            // or remove it while the file is in transit.
            state.view.addItem(figure).catch(error => notify(`Модель «${figure.name}»: ${error.message}`, true));
          }
        }
        if (refreshAll) {
          refreshAll = false;
          if (!state.uiBusy && !state.draggingAsset) state.view.models.pruneTemplates(assetReferences(state.project));
          refresh(); extensions()?.sync(); extensions()?.selectionChanged();
        }
        extensions()?.changed();
        if (state.role !== 'player') persist();
      }
    } catch (e) { notify('Ошибка синхронизации: ' + e.message, true); }
    finally { running = false; state.networkLoading = false; refreshCameraBlock(); }
  }
  return (project, moved = false) => {
    if (!moved) refreshAll = true;
    state.project = project; state.active = project.scenes.find(s => s.id === project.activeId);
    // The local scene controller owns this rebuild. It reads state.active
    // after the board is ready, including changes received in the meantime.
    if (state.openingScene === state.active.id) return;
    dirty = true; render();
  };
}
