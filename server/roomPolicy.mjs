import { safeJSON, clone, applyOperations, assetReferences } from '../src/network/protocol.js';
import { snapFigureToGrid } from '../src/core/figureSnap.js';
import { connectedBase, normalizeBase } from '../src/core/bases.js';
import { normalizeModelSize } from '../src/core/modelSize.js';
import { PERMISSIONS } from '../src/extensions/manifest.js';

const id = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(value) && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(value);
const finite = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export function validateProject(input) {
  const project = safeJSON(input);
  if (project?.version !== 1 || !Array.isArray(project.scenes) || !project.scenes.length || project.scenes.length > 100) throw new Error('Некорректный проект.');
  const sceneIds = new Set(), figureIds = new Set();
  const appearance = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || (!value.modelAssetId && !value.tokenAssetId)) throw new Error('Некорректная внешность персонажа.');
    for (const key of ['modelAssetId','tokenAssetId']) if (value[key] && !id(value[key])) throw new Error('Некорректный материал персонажа.');
    if (value.tokenFit !== undefined && !['contain','cover'].includes(value.tokenFit)) throw new Error('Некорректное кадрирование токена.');
  };
  if (project.characters !== undefined) {
    if (!Array.isArray(project.characters) || project.characters.length > 10000) throw new Error('Некорректная библиотека персонажей.');
    const ids = new Set(); for (const p of project.characters) {
      if (!id(p.id) || ids.has(p.id) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200) throw new Error('Некорректный персонаж.');
      ids.add(p.id); appearance(p);
      if (p.sourceAssetIds !== undefined && (!Array.isArray(p.sourceAssetIds) || p.sourceAssetIds.length > 1024 || p.sourceAssetIds.some(ref => !id(ref)))) throw new Error('Некорректный список материалов персонажа.');
    }
  }
  if (project.extensions !== undefined) {
    if (!Array.isArray(project.extensions) || project.extensions.length > 32) throw new Error('Некорректный список расширений.');
    for (const r of project.extensions) if (!r?.manifest || typeof r.enabled !== 'boolean' || !id(r.manifest.id) || !['everyone', 'gm'].includes(r.manifest.audience) || !Array.isArray(r.grants) || r.grants.some(p => !Object.hasOwn(PERMISSIONS, p))) throw new Error('Некорректное расширение.');
  }
  const data = value => {
    if (!value) return;
    if (typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 1048576) throw new Error('Некорректные данные расширений.');
    for (const v of Object.values(value)) safeJSON(v, 65536);
  };
  data(project.extensionData); data(project.extensionPrivateData);
  for (const scene of project.scenes) {
    data(scene.extensionData);
    if (!id(scene.id) || sceneIds.has(scene.id) || typeof scene.name !== 'string' || scene.name.length > 200 || !Array.isArray(scene.figures) || scene.figures.length > 1000) throw new Error('Некорректная сцена.');
    sceneIds.add(scene.id);
    const c = scene.config;
    if (c?.perspective !== undefined && !['2d', '3d', 'game', 'package'].includes(c.perspective)) throw new Error('Неизвестный вид сцены.');
    if (c?.perspective === 'package') {
      if (!id(c.packageId) || !['2d', '3d'].includes(c.dimension) || scene.figures.length || c.imageId || c.mapId) throw new Error('Некорректный пакет сцены.');
      if (scene.gameState !== undefined) {
        if (!scene.gameState || typeof scene.gameState !== 'object' || Array.isArray(scene.gameState)) throw new Error('Ожидался объект состояния сцены.');
        safeJSON(scene.gameState, 65536);
      }
    }
    if (c?.cinematic !== undefined && typeof c.cinematic !== 'boolean') throw new Error('Некорректный режим камеры.');
    if (!c || !['square', 'hex'].includes(c.grid) || !Number.isInteger(c.cols) || !Number.isInteger(c.rows) || !finite(c.cols, 2, 200) || !finite(c.rows, 2, 200)) throw new Error('Некорректная сетка.');
    for (const key of ['cellSize', 'mapWidth', 'mapHeight', 'gridOffsetX', 'gridOffsetZ']) if (c[key] !== undefined
      && !finite(c[key], key === 'cellSize' ? .05 : key.startsWith('gridOffset') ? -10000 : .1, key === 'cellSize' ? 20 : 10000)) throw new Error('Некорректный масштаб сетки или карты.');
    for (const ref of [c.imageId, c.mapId]) if (ref && !id(ref)) throw new Error('Некорректная ссылка на материал.');
    for (const f of scene.figures) {
      data(f.extensionData);
      if (f.locked !== undefined && typeof f.locked !== 'boolean') throw new Error('Некорректная блокировка объекта.');
      if (f.label !== undefined && (typeof f.label !== 'string' || f.label.length > 200)) throw new Error('Некорректная подпись объекта.');
      if (f.characterId !== undefined && !id(f.characterId)) throw new Error('Некорректная ссылка на персонажа.');
      if (f.appearance !== undefined) appearance(f.appearance);
      if (!id(f.id) || figureIds.has(f.id) || typeof f.name !== 'string' || f.name.length > 200 || !['stock', 'robot', 'glb', 'token', 'map-tile'].includes(f.kind) || (f.assetId && !id(f.assetId))) throw new Error('Некорректная миниатюра.');
      if (f.kind === 'map-tile' && (!f.assetId || !finite(f.mapSize?.width, .1, 10000) || !finite(f.mapSize?.height, .1, 10000))) throw new Error('Некорректный размер дополнительной карты.');
      figureIds.add(f.id);
      if (!['x', 'y', 'z'].every(k => finite(f.position?.[k], -10000, 10000)) || !finite(f.rotation, -360000, 360000) || !finite(f.scale, .1, 20) || !finite(f.elevation, -100, 1000) || typeof f.visible !== 'boolean') throw new Error('Некорректные параметры миниатюры.');
      if (f.base) { if (!connectedBase(f.base) || (f.base.textureId && !id(f.base.textureId))) throw new Error('Некорректная подставка.'); f.base = normalizeBase(f.base); }
      if (f.modelSize) f.modelSize = normalizeModelSize(f.modelSize);
    }
  }
  if (!sceneIds.has(project.activeId)) throw new Error('Активная сцена не найдена.');
  return project;
}
function publicData(data, extensionIds) { return Object.fromEntries(Object.entries(data || {}).filter(([key]) => extensionIds.has(key))); }
export function visibleProject(project, role) {
  if (role === 'gm') return clone(project);
  const extensions = (project.extensions || []).filter(r => r.enabled && r.manifest?.audience === 'everyone');
  const ids = new Set(extensions.map(r => r.manifest.id));
  const source = project.scenes.find(s => s.id === project.activeId);
  const scene = { id: source.id, name: source.name, config: clone(source.config), extensionData: publicData(source.extensionData, ids), figures: source.figures.filter(f => f.visible !== false).map(f => ({
    id: f.id, name: f.name, kind: f.kind, category: f.category, position: clone(f.position), rotation: f.rotation, scale: f.scale, elevation: f.elevation, visible: true,
    assetId: f.assetId, base: clone(f.base || null), modelSize: clone(f.modelSize || null), ...(f.locked !== undefined ? {locked:f.locked} : {}), ...(f.label !== undefined ? {label:f.label} : {}), ...(f.mapSize ? { mapSize: clone(f.mapSize) } : {}), ...(f.characterId ? { characterId: f.characterId } : {}), ...(f.appearance ? { appearance: clone(f.appearance) } : {}), owners: clone(f.owners || []), extensionData: publicData(f.extensionData, ids),
  })) };
  if (source.config.perspective === 'package') scene.gameState = clone(source.gameState ?? {});
  return { version: 1, activeId: scene.id, scenes: [scene], extensions: clone(extensions), extensionData: publicData(project.extensionData, ids) };
}
// A transient pose never mutates the project. Build a fresh, small packet so
// neither arbitrary fields nor private figures can cross this channel.
export function visibleMotion(project, data, role) {
  if (data.sceneId !== project.activeId) return null;
  const scene = project.scenes.find(s => s.id === data.sceneId);
  const f = scene.figures.find(item => item.id === data.id);
  if (!f || !f.visible || f.locked || (role !== 'gm' && f.kind === 'map-tile')) return null;
  const { position, rotation } = data;
  if (!['x', 'y', 'z'].every(k => finite(position?.[k], -10000, 10000)) || !finite(rotation, -360000, 360000)) return null;
  return { type: 'motion', sceneId: scene.id, id: f.id, position: { x: position.x, y: position.y, z: position.z }, rotation };
}

export function updateProject(project, raw, role) {
  const operations = safeJSON(raw, 2 * 1024 * 1024);
  if (!Array.isArray(operations) || !operations.length || operations.length > 300) throw new Error('Некорректный пакет изменений.');
  const result = clone(project);
  for (const op of operations) {
    if (!['project', 'scene', 'figure', 'scene.add', 'scene.remove', 'figure.add', 'figure.remove'].includes(op.scope)) throw new Error('Неизвестная операция.');
    const keys = [...Object.keys(op.patch || {}), ...(op.unset || [])];
    const lockedFigure = result.scenes.find(s=>s.id===op.sceneId)?.figures.find(f=>f.id===op.id);
    if (op.scope==='figure' && lockedFigure?.locked && op.patch?.position && op.patch.locked!==false && JSON.stringify(op.patch.position)!==JSON.stringify(lockedFigure.position)) throw new Error('Движение объекта заблокировано.');
    if (keys.some(k => ['id', 'version', 'scenes', 'figures'].includes(k))) throw new Error('Структуру проекта меняют отдельные операции.');
    if (role !== 'gm') {
      if (!['figure', 'figure.remove'].includes(op.scope) || op.sceneId !== result.activeId) throw new Error('Действие доступно только ГМу.');
      const f = result.scenes.find(s => s.id === op.sceneId)?.figures.find(f => f.id === op.id);
      if (!f || f.visible === false) throw new Error('Миниатюра недоступна.');
      if (f.kind === 'map-tile') throw new Error('Карты изменяет только ГМ.');
      if ((op.unset || []).length || keys.some(k => !['name', 'label', 'position', 'rotation', 'scale', 'elevation', 'base', 'modelSize', 'extensionData'].includes(k))) throw new Error('Нет прав на изменение этих полей.');
      if (op.patch?.base?.textureId && !assetReferences(visibleProject(result, 'player')).has(op.patch.base.textureId)) throw new Error('Текстура недоступна игроку.');
      if (op.patch?.extensionData) {
        const permitted = new Set((result.extensions || []).filter(r => r.enabled && r.manifest?.audience === 'everyone' && r.grants?.includes('storage')).map(r => r.manifest.id));
        const before = f.extensionData || {}, after = op.patch.extensionData;
        for (const key of Object.keys(after)) if (JSON.stringify(before[key]) !== JSON.stringify(after[key]) && !permitted.has(key)) throw new Error('Нет доступа к данным расширения.');
        // A player's filtered snapshot must never erase GM-only extension namespaces.
        op.patch.extensionData = { ...before, ...after };
      }
    }
    applyOperations(result, [op]);
    if (op.scope === 'figure') {
      const s = result.scenes.find(s => s.id === op.sceneId), f = s?.figures.find(f => f.id === op.id);
      if (f && !f.locked && s.config.snap && op.patch?.position) f.position = snapFigureToGrid(s.config, f, f.position);
    }
  }
  return validateProject(result);
}
