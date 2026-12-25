import { makeFigure } from '../core/project.js';
import { normalizeBase, connectedBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { nearestCell } from '../grids.js';
import { requirePermission, canLoad, canReadFigure, canEditFigure, jsonData } from './policy.js';

export function createExtensionAPI({ state, commands, session, persist, notify, refresh, openScene, listAssets, ui, overlays }) {
  const scene = () => { if (!state.active) throw new Error('Сцена не открыта.'); return state.active; };
  const figure = id => { const f = commands.figure(id); if (!f || !canReadFigure(f, session)) throw new Error('Миниатюра недоступна.'); return f; };
  const editable = id => { const f = figure(id); if (!canEditFigure(f, session) || (f.kind === 'map-tile' && session.role !== 'gm')) throw new Error('Нет прав на этот объект.'); return f; };
  // Only public fields cross the bridge. Other extensions' storage never does.
  function publicFigure(f) {
    const { id, name, kind, category, position, rotation, scale, elevation, visible, assetId, base, modelSize, mapSize, owners } = f;
    return structuredClone({ id, name, kind, category, position, rotation, scale, elevation, visible, assetId, base, modelSize, ...(mapSize ? { mapSize } : {}), owners: owners || [] });
  }
  const number = (v, min, max) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`Число должно быть в пределах ${min}…${max}.`); return v; };
  const string = (v, max = 100) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('Некорректная строка.'); return v; };
  function patchFigure(input) {
    const p = {};
    const allowed = ['id', 'name', 'position', 'rotation', 'scale', 'elevation', 'visible', 'base', 'modelSize', 'owners'];
    if (Object.keys(input).some(k => !allowed.includes(k))) throw new Error('Неизвестное поле миниатюры.');
    if ('name' in input) p.name = string(input.name);
    if ('position' in input) p.position = Object.fromEntries(['x', 'y', 'z'].map(k => [k, number(input.position?.[k], -10000, 10000)]));
    if ('rotation' in input) p.rotation = number(input.rotation, -360000, 360000);
    if ('scale' in input) p.scale = number(input.scale, .1, 20);
    if ('elevation' in input) p.elevation = number(input.elevation, -100, 1000);
    if ('visible' in input) { if (session.role !== 'gm' || typeof input.visible !== 'boolean') throw new Error('Видимость меняет только ГМ.'); p.visible = input.visible; }
    if ('owners' in input) {
      if (session.role !== 'gm' || !Array.isArray(input.owners) || input.owners.length > 100) throw new Error('Владельцев назначает только ГМ.');
      p.owners = input.owners.map(v => string(v, 100));
    }
    if ('base' in input) { if (input.base !== null && !connectedBase(input.base)) throw new Error('Клетки подставки должны быть связаны.'); p.base = input.base === null ? null : normalizeBase(input.base); }
    if ('modelSize' in input) p.modelSize = normalizeModelSize(input.modelSize);
    return p;
  }
  const busy = () => { if (state.uiBusy || state.draggingAsset) throw new Error('Сейчас выполняется другая операция с полем.'); };
  async function changed() { refresh(); persist(); }
  async function call(record, method, raw = {}) {
    if (!record.enabled || !canLoad(record.manifest, session)) throw new Error('Расширение недоступно.');
    const args = jsonData(raw, 262144);
    const allow = (p, gm = false) => requirePermission(record, session, p, gm);
    if (method === 'session.get') return { ...session, apiVersion: 1, extensionId: record.manifest.id, permissions: [...record.grants] };
    if (method === 'scene.get') { allow('scene.read'); return { id: scene().id, name: scene().name, config: structuredClone(scene().config) }; }
    if (method === 'scene.list') { allow('scene.manage', true); return state.project.scenes.map(s => ({ id: s.id, name: s.name })); }
    if (method === 'scene.open') { allow('scene.manage', true); busy(); if (!state.project.scenes.some(s => s.id === args.id)) throw new Error('Сцена не найдена.'); await openScene(args.id); return true; }
    if (method === 'figures.get') { allow('scene.read'); return scene().figures.filter(f => canReadFigure(f, session)).map(publicFigure); }
    if (method === 'figures.update') {
      allow('scene.write'); busy();
      if (!Array.isArray(args.items) || !args.items.length || args.items.length > 200) throw new Error('Нужно от 1 до 200 миниатюр.');
      const seen = new Set();
      const updates = args.items.map(item => {
        const f = editable(item.id); if (seen.has(f.id)) throw new Error('Повторяющийся ID.'); seen.add(f.id);
        if (f.locked && item.position) throw new Error('Движение объекта заблокировано.');
        return { f, patch: patchFigure(item), before: structuredClone(f) };
      });
      // Validate the entire batch first, then commit once. Roll back view and data on failure.
      try { for (const { f, patch } of updates) { commands.updateFigure(f.id, patch); commands.snapFigure(f.id); state.view.updateItem(f); } }
      catch (error) { for (const { f, before } of updates) { commands.updateFigure(f.id, before); state.view.updateItem(f); } throw error; }
      await changed(); return updates.map(({ f }) => publicFigure(f));
    }
    if (method === 'figures.add') {
      allow('scene.write', true); busy(); scene();
      if (scene().config.perspective === 'package') throw new Error('В ZIP-сцене нет стола для фигурок.');
      const position = args.position || { x: 0, y: 0, z: 0 };
      const f = makeFigure(args.assetId ? 'glb' : 'stock', string(args.name || 'Миниатюра'), position, args.assetId || null, args.category === 'props' ? 'props' : 'characters');
      Object.assign(f, patchFigure({ ...Object.fromEntries(Object.entries(args).filter(([key]) => !['assetId', 'category'].includes(key))), position }));
      state.uiBusy = true;
      try {
        if (args.assetId) {
          const asset = (await listAssets()).find(a => a.id === args.assetId && ['figure', 'prop'].includes(a.kind));
          if (!asset) throw new Error('Материал отсутствует в библиотеке.');
          if (asset.mediaType === 'image') f.kind = 'token';
        }
        commands.addFigure(f); commands.snapFigure(f.id);
        try { await state.view.addItem(commands.figure(f.id)); }
        catch (error) { commands.removeFigure(f.id); state.view.removeItem(f.id); throw error; }
        await changed(); return publicFigure(commands.figure(f.id));
      } finally { state.uiBusy = false; }
    }
    if (method === 'figures.remove') {
      allow('scene.write'); busy();
      if (!Array.isArray(args.ids) || args.ids.length > 200) throw new Error('Некорректный список миниатюр.');
      args.ids.forEach(editable);
      for (const id of args.ids) { commands.removeFigure(id); state.view.removeItem(id); }
      state.view.select(null); await changed(); return true;
    }
    if (method === 'scene.update') {
      allow('scene.manage', true); busy();
      if (Object.keys(args).some(k => !['name', 'config'].includes(k))) throw new Error('Неизвестное поле сцены.');
      const config = { ...scene().config };
      if (config.perspective === 'package' && args.config) throw new Error('Параметры ZIP-сцены задаёт её автор.');
      if (args.config) {
        if (Object.keys(args.config).some(k => !['cols', 'rows', 'grid', 'snap', 'showGrid', 'perspective'].includes(k))) throw new Error('Неизвестный параметр поля.');
        if ('perspective' in args.config && !['2d', '3d', 'game'].includes(args.config.perspective)) throw new Error('Неизвестный вид сцены.');
        for (const k of ['cols', 'rows']) if (k in args.config) { number(args.config[k], 2, 100); if (!Number.isInteger(args.config[k])) throw new Error('Размер поля должен быть целым.'); }
        if ('grid' in args.config && !['square', 'hex'].includes(args.config.grid)) throw new Error('Неизвестная сетка.');
        for (const k of ['snap', 'showGrid']) if (k in args.config && typeof args.config[k] !== 'boolean') throw new Error('Нужно логическое значение.');
        Object.assign(config, args.config);
        if (config.perspective === 'game') { config.snap = false; config.showGrid = false; }
      }
      const name = 'name' in args ? string(args.name) : scene().name;
      state.uiBusy = true;
      const previous = structuredClone(scene().config);
      try { await state.view.configure(config); commands.updateScene({ name, config }); await changed(); }
      catch (error) { await state.view.configure(previous); throw error; }
      finally { state.uiBusy = false; }
      return true;
    }
    if (method === 'grid.snap') { allow('scene.read'); return nearestCell(scene().config, number(args.x, -10000, 10000), number(args.z, -10000, 10000)); }
    if (method === 'selection.get') { allow('selection'); const f = commands.figure(state.view.selectedId); return f && canReadFigure(f, session) ? [f.id] : []; }
    if (method === 'selection.set') { allow('selection'); if (args.id !== null) figure(args.id); state.view.select(args.id); return true; }
    if (method === 'storage.getMany') {
      allow('storage');
      if (!Array.isArray(args.ids) || args.ids.length > 200) throw new Error('Не более 200 миниатюр на запрос.');
      return args.ids.map(id => ({ id, value: structuredClone(figure(id).extensionData?.[record.manifest.id] ?? null) }));
    }
    if (method.startsWith('storage.')) {
      allow('storage');
      if (args.scope === 'gm' && session.role !== 'gm') throw new Error('Секретные данные доступны только ГМу.');
      const target = args.scope === 'figure' ? (method === 'storage.set' ? editable(args.id) : figure(args.id)) : args.scope === 'scene' ? scene() : ['project', 'gm'].includes(args.scope) ? state.project : null;
      if (!target) throw new Error('Неизвестная область данных.');
      // Project/scene state is GM-writable; visible figures are shared by all players.
      if (method === 'storage.set' && args.scope !== 'figure' && session.role !== 'gm') throw new Error('Общие данные меняет только ГМ.');
      const ns = record.manifest.id;
      const field = args.scope === 'gm' ? 'extensionPrivateData' : 'extensionData';
      if (method === 'storage.get') return structuredClone(target[field]?.[ns] ?? null);
      if (method !== 'storage.set') throw new Error('Неизвестный метод.');
      const data = jsonData(args.value);
      const total = { ...(target[field] || {}), [ns]: data };
      if (new TextEncoder().encode(JSON.stringify(total)).byteLength > 1048576) throw new Error('Лимит данных расширений на объект — 1 МБ.');
      target[field] = total; persist(); ui.emit('storage.change'); return true;
    }
    if (method === 'library.list') { allow('library.read', true); return (await listAssets()).map(({ id, name, kind }) => ({ id, name, kind })); }
    if (method === 'overlays.set') {
      allow('overlays'); allow('scene.read'); busy();
      if (!Array.isArray(args.items) || args.items.length > 100) throw new Error('Не более 100 маркеров.');
      const seen = new Set();
      const items = args.items.map(item => {
        const id = string(item.id, 60); if (seen.has(id)) throw new Error('Повторяющийся ID маркера.'); seen.add(id);
        if (!['ring', 'sphere'].includes(item.shape) || !/^#[0-9a-f]{6}$/i.test(item.color || '')) throw new Error('Некорректный маркер.');
        if (item.figureId) figure(item.figureId);
        const position = item.position || { x: 0, y: .05, z: 0 };
        return { id, shape: item.shape, color: item.color, figureId: item.figureId || null, radius: number(item.radius ?? 1, .05, 50), opacity: number(item.opacity ?? .6, .05, 1),
          position: Object.fromEntries(['x', 'y', 'z'].map(k => [k, number(position[k], -10000, 10000)])) };
      });
      return overlays.set(record.manifest.id, items);
    }
    if (method === 'camera.get') { allow('camera'); return state.view.cameraInfo(); }
    if (method === 'camera.fit') { allow('camera'); state.view.fitCamera(); return true; }
    if (method === 'camera.follow') { allow('camera'); figure(args.id); state.view.select(args.id); state.view.attachToSelected(); return true; }
    if (method === 'camera.release') { allow('camera'); state.view.returnToTable(); return true; }
    if (method === 'ui.notify') { allow('ui'); notify(string(args.message, 300)); return true; }
    if (method === 'ui.actions') { allow('ui'); return ui.actions(record, args.items); }
    if (method === 'ui.resize') { allow('ui'); return ui.resize(record, number(args.width, 280, 1000), number(args.height, 180, 900)); }
    throw new Error(`Неизвестный метод SDK: ${method}.`);
  }
  return { call, publicFigure };
}
