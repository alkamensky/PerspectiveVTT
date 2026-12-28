import { gridCellSize, nearestCell } from '../grids.js';

export const palette = {
  'Лазурный': '#46caff', 'Коралловый': '#ff6464', 'Мятный': '#42e5a1', 'Янтарный': '#ffac42',
  'Сиреневый': '#bc91ff', 'Розовый': '#ff78c6', 'Салатовый': '#b3e955', 'Синий': '#658dff',
  'Бирюзовый': '#2ee2e2', 'Лимонный': '#ffe55a',
};
export const playerColors = Object.values(palette);
export const gmColor = '#ffffff';

// Sweep a round eraser between actual pointer events, even when both sampled
// points are far from the stroke. All coordinates here are CSS pixels.
export function touchesStroke(a, b, c, d, radius = 8) {
  function side(p, q, r) { return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); }
  function near(p, q, r) {
    const dx = q.x - p.x, dy = q.y - p.y, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((r.x - p.x) * dx + (r.y - p.y) * dy) / length2)) : 0;
    return (p.x + t * dx - r.x) ** 2 + (p.y + t * dy - r.y) ** 2 <= radius * radius;
  }
  return (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0)
    || near(a, b, c) || near(a, b, d) || near(c, d, a) || near(c, d, b);
}

export function measure(config, start, end, snap) {
  if (!snap) return { start, end, distance: Math.hypot(end.x - start.x, end.z - start.z) / gridCellSize(config) };
  const cell = point => ({ ...nearestCell(config, point.x, point.z), y: point.y });
  const a = cell(start), b = cell(end);
  const dc = b.col - a.col, dr = b.row - a.row;
  // Convert odd-row offset coordinates to axial coordinates, including negative rows.
  const dq = dc - Math.floor(b.row / 2) + Math.floor(a.row / 2);
  const distance = config.grid === 'hex'
    ? Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))
    : Math.max(Math.abs(dc), Math.abs(dr));
  return { start: a, end: b, distance };
}

export function cellCorners(config, point) {
  const size = gridCellSize(config), hex = config.grid === 'hex';
  const center = nearestCell(config, point.x, point.z);
  const radius = size / Math.sqrt(hex ? 3 : 2);
  return Array.from({ length: hex ? 6 : 4 }, (_, i) => {
    const angle = (i - .5) * Math.PI / (hex ? 3 : 2);
    return { x: center.x + radius * Math.cos(angle), y: point.y, z: center.z + radius * Math.sin(angle) };
  });
}
