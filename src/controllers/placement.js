import { makeFigure } from '../core/project.js';
import { snapFigureToGrid } from '../core/figureSnap.js';
import { normalizeBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { mapSizeForAsset } from '../importers/images.js';
import { gridCellSize } from '../grids.js';
import { snapMapTile } from '../core/mapTiles.js';

// A placement is temporary view state until the drop has succeeded.
export function createPlacement({ state, commands, persist, notify, activateAsset, setTool = () => {} }) {
  let current = null;

  function position(x, y) {
    if (!Number.isFinite(x + y)) return null;
    const point = state.view.pointFromClient(x, y);
    if (!point) return null;
    const horizontal = current.record?.kind === 'map-tile' ? snapMapTile(state.active.config, current.record, point, state.active.figures, state.view.camera.flatSpan * 12 / Math.max(1, state.view.canvas.clientHeight))
      : state.active.config.snap ? snapFigureToGrid(state.active.config, current.record, point) : point;
    return { x: horizontal.x, y: Math.max(0, point.y || 0), z: horizontal.z };
  }

  function show(session) {
    if (!session.record || !session.loaded) return;
    state.view.updateItem({ ...session.record, position: session.point || session.record.position, visible: !!session.point, placementPreview: true });
  }

  function prepare(session) {
    if (!session.record || session.loading) return session.loading;
    session.loading = (async () => {
      try {
        if (session.record.kind === 'map-tile') session.record.mapSize = await mapSizeForAsset(session.record.assetId, state.active.config);
        if (current !== session || state.active?.id !== session.sceneId) return;
        await state.view.addItem({ ...session.record, visible: false, placementPreview: true });
        session.loaded = true;
        if (current !== session || session.sceneId !== state.active?.id) state.view.removeItem(session.record.id);
        else show(session);
      } catch (error) {
        session.failed = true;
        state.view.removeItem(session.record.id);
        if (current === session) notify('Не удалось загрузить модель: ' + error.message, true);
      }
    })();
    return session.loading;
  }

  function cancel() {
    const session = current; current = null;
    // ModelView finishes populating its entry asynchronously; remove it only once
    // that work has completed, so a cancelled load cannot leave detached meshes.
    if (session?.record && session.loaded) state.view.removeItem(session.record.id);
  }

  function start(asset) {
    if (state.active?.config.perspective === 'package') return false;
    cancel();
    if (state.uiBusy || !state.active) return false;
    const kind = state.view.is2d && asset.kind === 'image' ? 'map-tile' : asset.kind;
    const model = ['glb', 'stock', 'robot', 'token', 'map-tile'].includes(kind);
    current = { asset, sceneId: state.active.id, point: null, record: model ? makeFigure(kind, asset.name, { x: 0, y: 0, z: 0 }, asset.id, asset.origin) : null };
    if (current.record && state.view.is2d && kind !== 'map-tile') current.record.scale = Math.max(.1, gridCellSize(state.active.config));
    if (current.record && asset.base) current.record.base = normalizeBase(asset.base);
    if (current.record && asset.modelSize) current.record.modelSize = normalizeModelSize(asset.modelSize);
    if (current.record && asset.characterId) { current.record.characterId = asset.characterId; current.record.characterName = asset.name; current.record.appearance = structuredClone(asset.appearance); }
    return true;
  }

  function move(x, y) {
    const session = current;
    if (!session || session.sceneId !== state.active?.id) return null;
    session.point = position(x, y);
    if (session.point) prepare(session);
    show(session);
    return session.failed ? null : session.point;
  }

  async function finish(x, y) {
    const session = current;
    if (!session || !move(x, y)) { cancel(); return false; }
    const point = { ...session.point };
    await prepare(session);
    if (current !== session || session.failed || state.active?.id !== session.sceneId) { if (current === session) cancel(); return false; }
    if (session.record) {
      const record = { ...session.record, position: point, visible: true };
      commands.addFigure(record);
      state.view.updateItem(record);
      if (record.kind === 'map-tile') setTool('maps');
      state.view.select(record.id);
      persist();
    } else await activateAsset(session.asset, point);
    current = null;
    return true;
  }
  return { start, move, finish, cancel };
}
