import { enableSurfaceGrid } from './surfaceGrid.js';

export function applyPresentation(entry, record, host) {
  const hidden = record.visible === false, ghost = hidden && !record.placementPreview && host.callbacks?.role === 'gm';
  const firstPerson = host.isGame && host.camera.followTargetId === record.id;
  entry.root.setEnabled(!firstPerson && (!hidden || ghost) && (!entry.isMapTile || host.is2d));
  for (const mesh of entry.root.getChildMeshes()) {
    mesh.visibility = ghost ? .3 : 1;
    if (record.category === 'props' && mesh.metadata?.figureId && !entry.isMapTile && !host.isGame) {
      enableSurfaceGrid(mesh, host);
    }
  }
  if (entry.tileGrid) entry.tileGrid.isVisible = !hidden && host.config.showGrid !== false;
  if (entry.ring) entry.ring.visibility = 1;
  if (entry.tileBorder) entry.tileBorder.visibility = 1;
}
