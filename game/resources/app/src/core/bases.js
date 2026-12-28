const clamp = (value, min, max, fallback) => Math.min(max, Math.max(min, Number(value) || fallback));
export function normalizeBase(value = {}) {
  value ||= {};
  const grid = value.grid === 'hex' ? 'hex' : 'square';
  const size = Math.round(clamp(value.size, 3, 11, 5)) | 1;
  const radius = (size - 1) / 2;
  const cells = [...new Map((Array.isArray(value.cells) ? value.cells : [[0, 0]]).filter(cell => Array.isArray(cell) && cell.length === 2 && cell.every(n => Number.isInteger(n) && Math.abs(n) <= radius)).map(cell => [cell.join(','), [...cell]])).values()];
  if (!cells.some(([q, r]) => q === 0 && r === 0)) cells.push([0, 0]);
  return { enabled: value.enabled !== false, shape: value.shape === 'custom' ? 'custom' : 'circle', grid, size,
    modelRotation: Math.round(clamp(value.modelRotation, -180, 180, 0)),
    diameter: clamp(value.diameter, .5, 8, 1.35), height: clamp(value.height, .05, 1, .16),
    cellSize: clamp(value.cellSize, .25, 3, 1), textureId: typeof value.textureId === 'string' ? value.textureId : null, cells };
}

export function baseCell(grid, q, r, scale = 1) {
  const x = grid === 'hex' ? q + r / 2 : q;
  const z = grid === 'hex' ? r * Math.sqrt(3) / 2 : r;
  const points = grid === 'hex' ? Array.from({ length: 6 }, (_, i) => {
    const a = (60 * i - 30) * Math.PI / 180;
    return [(x + Math.cos(a) / Math.sqrt(3)) * scale, (z + Math.sin(a) / Math.sqrt(3)) * scale];
  }) : [[x - .5, z - .5], [x + .5, z - .5], [x + .5, z + .5], [x - .5, z + .5]].map(point => point.map(v => v * scale));
  return { x: x * scale, z: z * scale, points };
}

export function connectedBase(value) {
  const base = normalizeBase(value);
  const remaining = new Set(base.cells.map(cell => cell.join(',')));
  const queue = [[0, 0]]; remaining.delete('0,0');
  const directions = base.grid === 'hex' ? [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let i = 0; i < queue.length; i++) for (const [dq, dr] of directions) {
    const next = [queue[i][0] + dq, queue[i][1] + dr];
    if (remaining.delete(next.join(','))) queue.push(next);
  }
  return remaining.size === 0;
}

// All selected cells have equal area, so their mean is the footprint centroid.
export function baseCentre(value) {
  const base = normalizeBase(value);
  if (base.shape === 'circle') return { x: 0, z: 0 };
  const centers = base.cells.map(([q, r]) => baseCell(base.grid, q, r, base.cellSize));
  return centers.reduce((sum, point) => ({ x: sum.x + point.x / centers.length, z: sum.z + point.z / centers.length }), { x: 0, z: 0 });
}

// One mesh, tessellated top/bottom and only exterior walls. Shared edges have no walls.
export function baseGeometry(value) {
  const base = normalizeBase(value);
  const centre = baseCentre(base);
  const outline = base.shape === 'circle' ? [Array.from({ length: 64 }, (_, i) => [Math.cos(i * Math.PI / 32) * base.diameter / 2, Math.sin(i * Math.PI / 32) * base.diameter / 2])]
    : base.cells.map(([q, r]) => baseCell(base.grid, q, r, base.cellSize).points);
  // Keep the miniature, rotation pivot and placement anchor at the same origin.
  const polygons = outline.map(polygon => polygon.map(([x, z]) => [x - centre.x, z - centre.z]));
  const positions = [], indices = [], uvs = [], edges = new Map();
  const vertexKey = point => point.map(n => Math.round(n * 1e6)).join(',');
  function triangle(a, b, c) {
    const offset = positions.length / 3;
    for (const point of [a, b, c]) { positions.push(...point); uvs.push(point[0] / 3 + .5, point[2] / 3 + .5); }
    indices.push(offset, offset + 1, offset + 2);
  }
  for (const polygon of polygons) {
    const center = polygon.reduce((sum, p) => [sum[0] + p[0] / polygon.length, sum[1] + p[1] / polygon.length], [0, 0]);
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      triangle([center[0], base.height, center[1]], [a[0], base.height, a[1]], [b[0], base.height, b[1]]);
      triangle([center[0], 0, center[1]], [b[0], 0, b[1]], [a[0], 0, a[1]]);
      const key = [vertexKey(a), vertexKey(b)].sort().join('|');
      if (edges.has(key)) edges.delete(key); else edges.set(key, [a, b]);
    }
  }
  for (const [a, b] of edges.values()) {
    triangle([a[0], 0, a[1]], [b[0], base.height, b[1]], [a[0], base.height, a[1]]);
    triangle([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], base.height, b[1]]);
  }
  const xs = polygons.flat().map(p => p[0]), zs = polygons.flat().map(p => p[1]);
  return { positions, indices, uvs, boundaryEdges: edges.size, width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...zs) - Math.min(...zs), radius: Math.max(...polygons.flat().map(([x, z]) => Math.hypot(x, z))) };
}
