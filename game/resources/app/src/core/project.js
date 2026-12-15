import { cellCenter } from '../grids.js';

/** @typedef {{x: number, y: number, z: number}} Position */
/** @typedef {{id: string, kind: string, name: string, category: string, position: Position, scale: number, rotation: number, elevation: number, visible: boolean, assetId: string|null}} FigureRecord */
/** @typedef {{id: string, name: string, config: object, figures: FigureRecord[]}} SceneRecord */

export const DEFAULT_CONFIG = Object.freeze({ perspective: '3d', cols: 24, rows: 16, grid: 'square', snap: true, showGrid: true, imageId: null, mapId: null });

export function isAvatar(figure) {
  return !!figure && !!figure.visible && !figure.locked && figure.category !== 'props' &&
    (figure.appearance ? !!figure.appearance.modelAssetId : ['stock', 'robot', 'glb'].includes(figure.kind));
}

/** @returns {FigureRecord} */
export function makeFigure(kind, name, position, assetId = null, category = 'characters') {
  return { id: crypto.randomUUID(), kind, name, category, position: { x: position.x, y: position.y || 0, z: position.z }, scale: 1, rotation: 0, elevation: 0, visible: true, assetId };
}

/** @returns {SceneRecord} */
export function makeScene(name = 'Новая сцена', config = DEFAULT_CONFIG, starter = false) {
  const figures = starter ? [makeFigure('robot', 'Мех разведки', cellCenter(config, 9, 6)), makeFigure('stock', 'Персонаж', cellCenter(config, 13, 9))] : [];
  return { id: crypto.randomUUID(), name, createdAt: Date.now(), config: { ...DEFAULT_CONFIG, ...config }, figures };
}

export function createProjectState(project) {
  if (!project?.scenes?.length) {
    const scene = makeScene('Первая экспедиция', DEFAULT_CONFIG, true);
    project = { version: 1, activeId: scene.id, scenes: [scene] };
  }
  return { project, active: null };
}
