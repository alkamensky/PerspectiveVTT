import { html } from './dom.js';
import { DEFAULT_CONFIG, makeScene } from '../core/project.js';
import { moveToFolder, foldersFor } from '../core/libraryFolders.js';
import { gridCellSize, gridMetrics } from '../grids.js';
import { putAsset } from '../storage.js';

export function createSceneEditor({
  state,
  commands,
  notify,
  persist,
  renderSceneLabels,
  renderShelf,
  renderLibrary,
  importFile,
  setTool = () => {},
}) {
  function clampCells(value) { return Math.max(2, Math.min(120, Math.round(Number(value) || 2))); }
  function sceneForm(type) {
    const edit = type === 'edit'; const cfg = edit ? state.active.config : DEFAULT_CONFIG;
    const dimensions = gridMetrics(cfg), flat = edit ? cfg.perspective === '2d' : true;
    const packaged = cfg.perspective === 'package';
    return `<section class="library-card"><h4>${edit ? 'Настройки текущей сцены' : 'Создать новую сцену'}</h4>
    <form id="${edit ? 'edit-scene-form' : 'new-scene-form'}" data-perspective="${flat ? '2d' : cfg.perspective === 'game' ? 'game' : '3d'}"><label>Название<input name="name" class="form-input" maxlength="80" value="${html(edit ? state.active.name : 'Новая сцена')}" required></label>
    <label>Вид сцены<select name="perspective" class="form-input" ${packaged ? 'disabled' : ''}>
      <option value="2d" ${flat ? 'selected' : ''}>2D — карта и токены</option>
      <option value="3d" ${!flat && !packaged && cfg.perspective !== 'game' ? 'selected' : ''}>3D — объёмный стол</option>
      <option value="game" ${cfg.perspective === 'game' ? 'selected' : ''}>Игровая 3D — от первого лица</option>
      ${!edit || packaged ? `<option value="package" ${packaged ? 'selected' : ''}>Игровая 2D или 3D — ZIP</option>` : ''}
    </select></label>
    <div class="package-settings">
      <strong id="package-title">${packaged ? 'Игровая ' + cfg.dimension.toUpperCase() : 'Готовая сцена'}</strong>
      <p id="package-info" role="status">${packaged ? 'Можешь переименовать сцену или заменить ZIP. Новая сборка сохранит общее состояние сцены.' : 'Выбери ZIP из dist. Вид сцены определится по scene.json.'}</p>
      <p>Открывай сцены от авторов, которым доверяешь. Код запускается в изолированном окне у всех участников комнаты.</p>
    </div>
    ${!edit || packaged ? '<a class="package-kit" href="./sdk/scene-kit.zip" download="PerspectiveVTT-Scene-Kit.zip">Скачать шаблон Vite · 2D и 3D</a>' : ''}
    <div class="game-settings">
      <label class="inline-check"><input name="cinematic" type="checkbox" ${cfg.cinematic ? 'checked' : ''}> Начинать с облёта сцены</label>
      <p>Размести 3D-персонажей на карте. Каждый игрок сможет выбрать свободного аватара и двигаться без привязки к сетке.</p>
    </div>
    <div class="field-grid"><label>Ширина карты<input name="cols" class="form-input" type="number" min="0.1" max="10000" step="any" value="${flat ? dimensions.width : cfg.cols}" required></label><label>Высота карты<input name="rows" class="form-input" type="number" min="0.1" max="10000" step="any" value="${flat ? dimensions.depth : cfg.rows}" required></label></div>
    <label class="table-settings">Геометрия сетки<select name="grid" class="form-input"><option value="square" ${cfg.grid === 'square' ? 'selected' : ''}>Квадраты</option><option value="hex" ${cfg.grid === 'hex' ? 'selected' : ''}>Гексы (вершиной вверх)</option></select></label>
    <label class="scene-2d-settings">Размер ячейки<input name="cellSize" class="form-input" type="number" min="0.05" max="20" step="any" value="${gridCellSize(cfg)}" required></label>
    <p class="table-settings"><label class="inline-check"><input name="snap" type="checkbox" ${cfg.snap !== false ? 'checked' : ''}> Магнит к ячейкам</label><label class="inline-check"><input name="showGrid" type="checkbox" ${cfg.showGrid !== false ? 'checked' : ''}> Показывать сетку</label></p>
    ${edit && cfg.imageId ? '<label class="inline-check"><input name="clear-image" type="checkbox"> Убрать покрытие</label>' : ''}
    ${edit && cfg.mapId ? '<label class="inline-check"><input name="clear-map" type="checkbox"> Убрать 3D-карту</label>' : ''}
    ${edit ? `<button type="button" class="scene-delete" data-action="delete-scene" data-id="${html(state.active.id)}" ${state.project.scenes.length < 2 ? 'disabled' : ''}>Удалить сцену</button>` : ''}
    <button type="submit" class="primary">${edit ? 'Сохранить параметры' : '＋ Создать сцену'}</button></form></section>`;
  }

  async function saveSceneForm(form, isEdit, sourceFile = null, companions = [], manifest = null) {
    if (state.uiBusy) return;
    const f = new FormData(form);
    const config = { ...(isEdit ? state.active.config : DEFAULT_CONFIG), cols: clampCells(f.get('cols')), rows: clampCells(f.get('rows')), grid: f.get('grid') === 'hex' ? 'hex' : 'square', snap: f.has('snap'), showGrid: f.has('showGrid') };
    const packaged = form.elements.perspective.value === 'package';
    config.perspective = packaged ? 'package' : ['2d', 'game'].includes(f.get('perspective')) ? f.get('perspective') : '3d';
    if (packaged) {
      if (isEdit && state.active.config.perspective !== 'package') throw new Error('Создай отдельную сцену из ZIP.');
      if (sourceFile && manifest) {
        const asset = await putAsset(sourceFile, 'scene');
        Object.assign(config, { packageId: asset.id, dimension: manifest.dimension });
      } else if (!isEdit || sourceFile) throw new Error('Выбери ZIP игровой сцены.');
      Object.assign(config, { cols: 24, rows: 16, grid: 'square', snap: false, showGrid: false, mapId: null, imageId: null });
    }
    if (config.perspective === 'game') {
      Object.assign(config, { grid: 'square', snap: false, showGrid: false, cinematic: f.has('cinematic') });
    } else delete config.cinematic;
    if (config.perspective === '2d') {
      config.mapWidth = Math.max(.1, Math.min(10000, Number(f.get('cols')) || 24));
      config.mapHeight = Math.max(.1, Math.min(10000, Number(f.get('rows')) || 16));
      config.cellSize = Math.max(.05, Math.min(20, Number(f.get('cellSize')) || 1));
    }
    if (config.perspective === '3d' && config.cols * config.rows > 5000 && !confirm('Поле содержит более 5000 клеток — сетка может работать медленно. Продолжить?')) return;
    const name = String(f.get('name') || '').trim() || 'Без названия';
    if (f.has('clear-image')) config.imageId = null;
    if (f.has('clear-map')) config.mapId = null;
    if (sourceFile && !packaged) {
      const kind = /\.(png|jpe?g|webp)$/i.test(sourceFile.name) ? 'image' : 'map';
      if (kind === 'map' && config.perspective === '2d') { notify('Для 2D-сцены выбери карту PNG, JPG или WebP.', true); return false; }
      const asset = await importFile(sourceFile, kind, false, null, companions);
      if (!asset) return false;
      config[kind === 'image' ? 'imageId' : 'mapId'] = asset.id;
    }
    if (isEdit) {
      state.uiBusy = true;
      try { commands.updateScene({ name, config }); await state.view.configure(config, true); if (!state.view.is2d && state.toolMode === 'maps') setTool('select'); renderSceneLabels(); persist(); notify('Параметры сцены сохранены.'); }
      catch (e) { notify('Не удалось изменить параметры: ' + e.message, true); return false; }
      finally { state.uiBusy = false; }
    } else {
      const scene = makeScene(name, config);
      if (packaged) scene.gameState = {};
      commands.addScene(scene);
      const folder = state.libraryFolder?.scenes;
      if (foldersFor(state.project, 'scenes').some(item => item.id === folder)) moveToFolder(state.project, 'scenes', scene.id, folder);
      persist();
      if (!packaged) notify(`Сцена «${name}» добавлена в библиотеку.`);
      state.activeCategory = 'scenes'; state.shelfOpen = true;
    }
    await renderShelf(); await renderLibrary();
    return true;
  }
  return { sceneForm, saveSceneForm };
}
