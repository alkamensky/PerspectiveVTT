import { $, niceName } from '../ui/dom.js';
import { listAssets, putAsset } from '../storage.js';
import { isModelFile, prepareModel } from '../importers/models.js';
import { deliverModel, needsCopy } from '../network/model-delivery.js';
import { moveToFolder, foldersFor, folderOf } from '../core/libraryFolders.js';
import { normalizeBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { characterDescriptor } from '../core/characters.js';

export function createAssetController({
  state,
  notify,
  addFigure,
  openScene,
  changeTexture,
  changeMap,
  renderShelf,
  renderLibrary,
  persist,
}) {

  async function demoFigure(position) {
    if (state.uiBusy) return;
    try {
      let asset = (await listAssets('figure')).find(a => a.name === 'demo-animated-robot.glb');
      if (!asset) {
        const response = await fetch('./examples/demo-animated-robot.glb');
        if (!response.ok) throw new Error('Демо-файл недоступен.');
        asset = await putAsset(new File([await response.blob()], 'demo-animated-robot.glb', { type:'model/gltf-binary' }), 'figure');
      }
      await addFigure('glb', 'Анимированный робот', asset.id, position);
      if (state.activeCategory === 'characters') await renderShelf();
    } catch (e) { notify('Не удалось загрузить демо-GLB: ' + e.message, true); }
  }

  async function activateAsset(asset, position = null) {
    if (state.uiBusy) { notify('Подожди окончания загрузки.', true); return; }
    if (asset.kind === 'scene') { await openScene(asset.id); return; }
    if (state.active?.config.perspective === 'package') { notify('Добавляй материалы игровой сцены в её проект Vite.', true); return; }
    if (asset.kind === 'image') { if (state.view.is2d) await addFigure('map-tile', asset.name, asset.id, position, 'maps'); else await changeTexture(asset.id); return; }
    if (asset.kind === 'map') { if (state.view.is2d) { notify('Объёмная карта доступна в 3D-сцене. Для 2D выбери изображение карты.', true); return; } await changeMap(asset.id); return; }
    if (asset.kind === 'stock' || asset.kind === 'robot') { await addFigure(asset.kind, asset.name, null, position, asset.origin, asset.base, asset.modelSize); return; }
    if (asset.kind === 'demo') { await demoFigure(position); return; }
    if (asset.kind === 'glb') { await addFigure('glb', asset.name, asset.id, position, asset.origin, asset.base, asset.modelSize, asset); }
    if (asset.kind === 'token') { await addFigure('token', asset.name, asset.id, position, asset.origin, asset.base, asset.modelSize, asset); }
  }

  async function importFile(file, kind, apply = false, position = null, companions = [], options = {}) {
    if (!file) return;
    const imageToken = ['figure', 'prop'].includes(kind) && /\.(png|jpe?g|webp)$/i.test(file.name);
    if (kind !== 'image' && !imageToken && !isModelFile(file)) { notify('Поддерживаются GLB, FBX и изображения PNG, JPG, WebP.', true); return null; }
    if (kind === 'image' && !/^image\/(png|jpeg|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) { notify('Поддерживаются PNG, JPG, WEBP.', true); return; }
    if (file.size > 150*1024*1024 && !confirm('Файл больше 150 МБ и может замедлить браузер. Продолжить?')) return;
    try {
      if (kind !== 'image' && /\.fbx$/i.test(file.name)) notify(`Подготовка FBX: ${file.name}…`);
      const prepared = kind === 'image' || imageToken ? { file, metadata: imageToken ? { mediaType: 'image' } : {} } : await prepareModel(file, companions);
      const asset = await putAsset(prepared.file, kind, { ...prepared.metadata, ...(!imageToken && ['figure', 'prop'].includes(kind) && options.base ? { base: normalizeBase(options.base) } : {}), ...(!imageToken && ['figure', 'prop'].includes(kind) && options.modelSize ? { modelSize: normalizeModelSize(options.modelSize) } : {}) });
      // Prepare future room uploads without delaying placement or touching the source file.
      if (needsCopy({ ...asset, size: prepared.file.size })) void deliverModel({ ...asset, blob: prepared.file });
      if (!imageToken && ['figure', 'prop'].includes(kind) && options.modelSize) {
        asset.modelSize = normalizeModelSize(options.modelSize);
        state.project.assetSizeDefaults ||= {}; state.project.assetSizeDefaults[asset.id] = asset.modelSize; persist();
      }
      if (!imageToken && ['figure', 'prop'].includes(kind) && Object.hasOwn(options, 'base')) {
        asset.base = normalizeBase(options.base || { enabled: false });
        state.project.assetBaseDefaults ||= {};
        state.project.assetBaseDefaults[asset.id] = asset.base;
        persist();
      }
      const category = kind === 'image' || kind === 'map' ? 'maps' : kind === 'prop' ? 'props' : 'characters';
      if (kind === 'figure' && state.characterManager) await state.characterManager.accept(asset, { ...options, name: niceName(file.name) });
      const folder = state.libraryFolder?.[category];
      if (!folderOf(state.project, category, asset.id) && foldersFor(state.project, category).some(item => item.id === folder)) {
        moveToFolder(state.project, category, asset.id, folder); persist();
      }
      if (apply) {
        if (kind === 'image') { if (state.view.is2d) await addFigure('map-tile', niceName(asset.name), asset.id, position, 'maps'); else await changeTexture(asset.id); }
        else if (kind === 'map') await changeMap(asset.id);
        else if (kind === 'figure' && asset.characterId) await activateAsset(characterDescriptor(await state.characterManager.profile(asset.characterId), state.view.is2d), position);
        else await addFigure(imageToken ? 'token' : 'glb', niceName(asset.name), asset.id, position, kind === 'prop' ? 'props' : 'characters', imageToken ? null : asset.base, imageToken ? null : asset.modelSize);
      }
      await renderShelf();
      if (!$('library-backdrop').hidden) await renderLibrary();
      if (!apply) notify(`Добавлено в библиотеку: ${asset.name}`);
      return asset;
    } catch (e) { notify('Ошибка импорта: ' + e.message, true); return null; }
  }
  return { demoFigure, activateAsset, importFile };
}
