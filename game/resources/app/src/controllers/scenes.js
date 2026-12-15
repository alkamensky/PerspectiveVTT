import { $ } from '../ui/dom.js';
import { cellCenter, nearestCell } from '../grids.js';
import { makeFigure } from '../core/project.js';
import { normalizeBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { snapFigureToGrid } from '../core/figureSnap.js';
import { mapSizeForAsset } from '../importers/images.js';
import { gridCellSize, gridMetrics } from '../grids.js';
import { assetReferences } from '../network/protocol.js';

export function createSceneController({
  state,
  commands,
  notify,
  persist,
  selectedRecord,
  renderSelection,
  renderCameraControls,
  renderShelf,
  renderLibrary,
  setTool = () => {},
}) {
  let sceneOpenToken = 0;
  function defaultPosition() {
    const i = state.active.figures.length, cols = state.active.config.cols, rows = state.active.config.rows;
    return cellCenter(state.active.config, Math.min(cols - 1, 2 + (i % Math.min(8, cols))), Math.min(rows - 1, 2 + Math.floor(i / 8)));
  }

  function currentPlacement(clientX, clientY) {
    const point = state.view.pointFromClient(clientX, clientY);
    if (!point) return defaultPosition();
    const { x, z, y } = point;
    if (state.active.config.snap) return { ...nearestCell(state.active.config, x, z), y: Math.max(0, y || 0) };
    return { x, z, y: Math.max(0, y || 0) };
  }

  function renderSceneLabels() {
    state.packages?.sync();
    $('active-title').textContent = state.active?.name || 'Нет сцены';
    $('active-scene-button').title = 'Сцены: ' + $('active-title').textContent;
    $('active-scene-button').setAttribute('aria-label', 'Выбрать сцену. Текущая: ' + $('active-title').textContent);
    $('toggle-grid').dataset.on = String(state.active.config.showGrid !== false);
    $('toggle-grid').setAttribute('aria-pressed', String(state.active.config.showGrid !== false));
    $('toggle-snap').dataset.on = String(state.active.config.snap !== false);
    $('toggle-snap').setAttribute('aria-pressed', String(state.active.config.snap !== false));
  }

  async function openScene(id) {
    const scene = state.project.scenes.find(s => s.id === id);
    if (!scene || state.uiBusy) return;
    const token = ++sceneOpenToken;
    state.uiBusy = true;
    state.openingScene = scene.id;
    try {
      commands.openScene(scene.id);
      state.view.clearItems();
      state.view.sceneId = scene.id;
      state.view.models.pruneTemplates(assetReferences(state.project));
      await state.view.configure(scene.config, true);
      if (!state.view.is2d && state.toolMode === 'maps') setTool('select');
      if (token !== sceneOpenToken || state.active.id !== scene.id) return;
      // The room may have advanced during configure. Use the latest records
      // and render their roots now, without blocking input on model files.
      for (const fig of state.active.figures) {
        state.view.addItem(fig).catch(e => notify(`Модель «${fig.name}» не загрузилась: ${e.message}`, true));
      }
      if (state.view.is2d) state.view.fitCamera();
      renderSceneLabels(); renderSelection(); renderCameraControls(); persist();
    } catch (e) { notify('Ошибка открытия сцены: ' + e.message, true); }
    finally { state.openingScene = null; state.uiBusy = false; }
    // Refreshing library thumbnails no longer changes project data. It must
    // not prevent a save or a window close after the scene is ready.
    await renderShelf();
  }

  async function addFigure(kind, name, assetId = null, position = null, category = 'characters', base = null, modelSize = null, character = null) {
    if (state.uiBusy || !state.active) return;
    const fig = makeFigure(kind, name, position || defaultPosition(), assetId, category);
    if (character?.characterId) { fig.characterId = character.characterId; fig.characterName = character.name; fig.appearance = structuredClone(character.appearance); }
    if (kind === 'map-tile') {
      fig.mapSize = await mapSizeForAsset(assetId, state.active.config);
      if (!position) fig.position = { x: gridMetrics(state.active.config).width / 2 + fig.mapSize.width / 2, y: 0, z: 0 };
    } else if (state.view.is2d) fig.scale = Math.max(.1, gridCellSize(state.active.config));
    if (base) fig.base = normalizeBase(base);
    if (modelSize) fig.modelSize = normalizeModelSize(modelSize);
    if (state.active.config.snap) fig.position = snapFigureToGrid(state.active.config, fig, fig.position);
    state.uiBusy = true;
    try { await state.view.addItem(fig); commands.addFigure(fig); if (kind === 'map-tile') setTool('maps'); state.view.select(fig.id); persist(); notify(`Добавлено: ${name}`); }
    catch (e) { notify('Не удалось добавить миниатюру: ' + e.message, true); }
    finally { state.uiBusy = false; }
  }

  async function duplicateSelected() {
    const fig = selectedRecord(); if (!fig || state.uiBusy) return;
    const newPosition = { ...fig.position, x: fig.position.x + 1 };
    if (state.active.config.snap) Object.assign(newPosition, snapFigureToGrid(state.active.config, fig, newPosition));
    const copy = { ...fig, id:crypto.randomUUID(), name:fig.name + ' (копия)', position:newPosition };
    state.uiBusy = true;
    try { await state.view.addItem(copy); commands.addFigure(copy); state.view.select(copy.id); persist(); }
    catch (e) { notify('Не удалось скопировать: ' + e.message, true); }
    finally { state.uiBusy = false; }
  }

  function deleteSelected() {
    const fig = selectedRecord(); if (!fig) return;
    commands.removeFigure(fig.id); state.view.removeItem(fig.id); state.view.select(null); renderCameraControls(); persist(); notify('Объект удалён со сцены.');
  }

  async function changeTexture(assetId) {
    if (!state.active || state.uiBusy) return;
    try { commands.updateConfig({ imageId: assetId }); await state.view.setFloorTexture(assetId); persist(); await renderShelf(); if (!$('library-backdrop').hidden) await renderLibrary(); notify(assetId ? 'Текстура поля изменена.' : 'Текстура убрана.'); }
    catch (e) { notify('Не удалось применить текстуру: ' + e.message, true); }
  }

  async function changeMap(assetId) {
    if (!state.active || state.uiBusy) return;
    try { commands.updateConfig({ mapId: assetId }); await state.view.setMap(assetId); commands.updateConfig({ mapId: state.view.config.mapId }); persist(); await renderShelf(); if (!$('library-backdrop').hidden) await renderLibrary(); notify(assetId ? '3D-карта загружена.' : '3D-карта убрана.'); }
    catch (e) { notify('Ошибка импорта карты: ' + e.message, true); }
  }
  return { defaultPosition, currentPlacement, renderSceneLabels, openScene, addFigure, duplicateSelected, deleteSelected, changeTexture, changeMap };
}
