import { gridMetrics } from '../grids.js';

export function tileDimensions(record) {
  const scale = Math.max(.1, Math.min(20, Number(record.scale) || 1));
  return { width: Math.max(.1, Number(record.mapSize?.width) || 10) * scale, height: Math.max(.1, Number(record.mapSize?.height) || 10) * scale };
}
export function tileBounds(record) {
  const { width, height } = tileDimensions(record), angle = (record.rotation || 0) * Math.PI / 180;
  const halfX = (Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height) / 2;
  const halfZ = (Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height) / 2;
  const { x = 0, z = 0 } = record.position || {};
  return { minX: x - halfX, maxX: x + halfX, minZ: z - halfZ, maxZ: z + halfZ };
}
export function mainMapBounds(config) {
  const { width, depth } = gridMetrics(config);
  return { minX: -width / 2, maxX: width / 2, minZ: -depth / 2, maxZ: depth / 2 };
}
export function mapBounds(config, figures = []) {
  const bounds = mainMapBounds(config);
  for (const f of figures) if (f.kind === 'map-tile' && f.visible !== false) {
    const b = tileBounds(f);
    bounds.minX = Math.min(bounds.minX, b.minX); bounds.maxX = Math.max(bounds.maxX, b.maxX);
    bounds.minZ = Math.min(bounds.minZ, b.minZ); bounds.maxZ = Math.max(bounds.maxZ, b.maxZ);
  }
  return bounds;
}
export function snapMapTile(config, record, point, figures = [], tolerance = .25) {
  if (config.snap === false) return { ...point };
  const own = tileBounds({ ...record, position: point });
  const targets = [mainMapBounds(config), ...figures.filter(f => f.kind === 'map-tile' && f.id !== record.id && f.visible !== false).map(tileBounds)];
  let dx = 0, dz = 0, bestX = tolerance, bestZ = tolerance;
  for (const b of targets) {
    // Only nearby rectangles attract: distant parallel edges must not pull a tile.
    if (own.maxZ >= b.minZ - tolerance && own.minZ <= b.maxZ + tolerance) {
      for (const delta of [b.minX - own.maxX, b.maxX - own.minX, b.minX - own.minX, b.maxX - own.maxX]) {
        if (Math.abs(delta) < bestX) { bestX = Math.abs(delta); dx = delta; }
      }
    }
    if (own.maxX >= b.minX - tolerance && own.minX <= b.maxX + tolerance) {
      for (const delta of [b.minZ - own.maxZ, b.maxZ - own.minZ, b.minZ - own.minZ, b.maxZ - own.maxZ]) {
        if (Math.abs(delta) < bestZ) { bestZ = Math.abs(delta); dz = delta; }
      }
    }
  }
  return { ...point, x: point.x + dx, z: point.z + dz };
}
