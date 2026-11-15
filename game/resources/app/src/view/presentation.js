export function applyPresentation(entry, record, host) {
  const hidden = record.visible === false, ghost = hidden && host.callbacks?.role === 'gm';
  entry.root.setEnabled((!hidden || ghost) && (!entry.isMapTile || host.is2d));
  for (const mesh of entry.root.getChildMeshes()) mesh.visibility = ghost ? .3 : 1;
  if (entry.tileGrid) entry.tileGrid.isVisible = !hidden && host.config.showGrid !== false;
  if (entry.ring) entry.ring.visibility = 1;
  if (entry.tileBorder) entry.tileBorder.visibility = 1;
}
