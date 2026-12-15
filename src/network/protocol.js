// Identified records, not array indices: simultaneous edits cannot target the wrong miniature.
export const clone = value => structuredClone(value);
export const isPose = op => op.scope === 'figure' && !op.unset?.length && op.patch &&
  Object.keys(op.patch).every(key => key === 'position' || key === 'rotation');
export function safeJSON(value, limit = 16 * 1024 * 1024) {
  const text = JSON.stringify(value);
  if (!text || new TextEncoder().encode(text).length > limit) throw new Error('Слишком большой сетевой пакет.');
  return JSON.parse(text, (key, v) => { if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Недопустимый ключ.'); return v; });
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function fields(before, after, ignored) {
  const patch = {}, unset = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (ignored.includes(key) || equal(before[key], after[key])) continue;
    if (!(key in after)) unset.push(key); else patch[key] = clone(after[key]);
  }
  return { patch, unset };
}
export function diffProject(before, after) {
  const ops = [];
  const emitFields = (scope, a, b, ignored, ids = {}) => { const changes = fields(a, b, ignored); if (Object.keys(changes.patch).length || changes.unset.length) ops.push({ scope, ...ids, ...changes }); };
  emitFields('project', before, after, ['scenes', 'version']);
  const oldScenes = new Map(before.scenes.map(s => [s.id, s]));
  for (const scene of after.scenes) {
    const old = oldScenes.get(scene.id);
    if (!old) { ops.push({ scope: 'scene.add', value: clone(scene) }); continue; }
    oldScenes.delete(scene.id); emitFields('scene', old, scene, ['id', 'figures'], { sceneId: scene.id });
    const oldFigures = new Map(old.figures.map(f => [f.id, f]));
    for (const figure of scene.figures) {
      const previous = oldFigures.get(figure.id);
      if (!previous) ops.push({ scope: 'figure.add', sceneId: scene.id, value: clone(figure) });
      else { oldFigures.delete(figure.id); emitFields('figure', previous, figure, ['id'], { sceneId: scene.id, id: figure.id }); }
    }
    for (const id of oldFigures.keys()) ops.push({ scope: 'figure.remove', sceneId: scene.id, id });
  }
  for (const id of oldScenes.keys()) ops.push({ scope: 'scene.remove', id });
  return ops;
}
export function applyOperations(project, operations) {
  for (const op of operations) {
    if (op.scope === 'scene.add') { if (!project.scenes.some(s => s.id === op.value.id)) project.scenes.push(clone(op.value)); continue; }
    if (op.scope === 'scene.remove') { project.scenes = project.scenes.filter(s => s.id !== op.id); continue; }
    const scene = project.scenes.find(s => s.id === op.sceneId);
    if (op.scope === 'figure.add') { if (!scene) throw new Error('Сцена не найдена.'); if (!scene.figures.some(f => f.id === op.value.id)) scene.figures.push(clone(op.value)); continue; }
    if (op.scope === 'figure.remove') { if (scene) scene.figures = scene.figures.filter(f => f.id !== op.id); continue; }
    const target = op.scope === 'project' ? project : op.scope === 'scene' ? scene : op.scope === 'figure' ? scene?.figures.find(f => f.id === op.id) : null;
    if (!target) throw new Error('Объект уже удалён или сцена сменилась.');
    for (const key of op.unset || []) delete target[key];
    Object.assign(target, clone(op.patch || {}));
  }
  return project;
}
export function assetReferences(project, visibleOnly = false) {
  let scene = project.scenes.find(s => s.id === project.activeId);
  if (scene && visibleOnly) scene = { ...scene, figures: scene.figures.filter(f => f.visible !== false) };
  if (scene?.config?.perspective === 'package') return new Set([scene.config.packageId]);
  if (scene?.config?.perspective === '2d') return new Set([scene.config.imageId, ...scene.figures.flatMap(f => f.appearance ? [f.appearance.tokenAssetId] : ['token', 'map-tile'].includes(f.kind) ? [f.assetId] : [])].filter(Boolean));
  return new Set(scene ? [scene.config?.imageId, scene.config?.mapId, ...scene.figures.filter(f => f.kind !== 'map-tile').flatMap(f => [f.appearance ? f.appearance.modelAssetId || f.appearance.tokenAssetId : f.assetId, f.base?.enabled ? f.base.textureId : null])].filter(Boolean) : []);
}
