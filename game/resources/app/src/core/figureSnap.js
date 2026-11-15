import { nearestCell, gridMetrics, cellCenter } from '../grids.js';
import { normalizeBase, baseCentre, baseCell } from './bases.js';

// Cell centres in world axes relative to the miniature/base centroid.
export function footprintCentres(figure) {
  if (!figure?.base || figure.base.enabled === false) return [{ x: 0, z: 0 }];
  const base = normalizeBase(figure.base);
  if (base.shape !== 'custom') return [{ x: 0, z: 0 }];
  const centre = baseCentre(base), scale = figure.scale || 1;
  const angle = (figure.rotation || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return base.cells.map(([q, r]) => {
    const point = baseCell(base.grid, q, r, base.cellSize);
    const x = (point.x - centre.x) * scale, z = (point.z - centre.z) * scale;
    return { x: cos * x + sin * z, z: -sin * x + cos * z };
  });
}

export function snapFigureToGrid(spec, figure, point) {
  if (spec.snap === false || figure?.kind === 'map-tile') return { ...point };
  const offsets = footprintCentres(spec.perspective === '2d' ? { ...figure, base: null } : figure);
  const anchor = offsets.reduce((best, offset) => offset.x ** 2 + offset.z ** 2 < best.x ** 2 + best.z ** 2 - 1e-9 ? offset : best);
  const target = { x: point.x + anchor.x, z: point.z + anchor.z };
  const nearest = nearestCell(spec, target.x, target.z);
  if (offsets.length === 1) return { ...point, x: nearest.x - anchor.x, z: nearest.z - anchor.z };
  const m = gridMetrics(spec), candidates = [];
  // For compatible footprints solve the entire grid translation, including edges.
  // Hex grids have two row parities; each gives one rectangular range of anchors.
  for (const parity of spec.grid === 'hex' ? [0, 1] : [0]) {
    let colMin = 0, colMax = m.cols - 1, rowMin = 0, rowMax = m.rows - 1, compatible = true;
    for (const offset of offsets) {
      const dx = offset.x - anchor.x, dz = offset.z - anchor.z;
      const dr = Math.round(dz / (spec.grid === 'hex' ? Math.sqrt(3) / 2 : 1));
      const rowParity = ((parity + dr) % 2 + 2) % 2;
      const dc = Math.round(dx - (spec.grid === 'hex' ? (rowParity - parity) / 2 : 0));
      if (Math.abs(dz - dr * (spec.grid === 'hex' ? Math.sqrt(3) / 2 : 1)) > 1e-5 || Math.abs(dx - dc - (spec.grid === 'hex' ? (rowParity - parity) / 2 : 0)) > 1e-5) { compatible = false; break; }
      colMin = Math.max(colMin, -dc); colMax = Math.min(colMax, m.cols - 1 - dc);
      rowMin = Math.max(rowMin, -dr); rowMax = Math.min(rowMax, m.rows - 1 - dr);
    }
    if (!compatible || colMin > colMax || rowMin > rowMax) continue;
    let row;
    if (spec.grid === 'hex') {
      const first = rowMin + ((parity - rowMin % 2 + 2) % 2), last = rowMax - ((rowMax % 2 - parity + 2) % 2);
      if (first > last) continue;
      const rough = (target.z + m.depth / 2 - m.radius) / (Math.sqrt(3) / 2);
      row = Math.max(first, Math.min(last, parity + 2 * Math.round((rough - parity) / 2)));
    } else row = Math.max(rowMin, Math.min(rowMax, nearest.row));
    const start = cellCenter(spec, 0, row);
    const col = Math.max(colMin, Math.min(colMax, Math.round(target.x - start.x)));
    const cell = cellCenter(spec, col, row);
    candidates.push({ x: cell.x - anchor.x, z: cell.z - anchor.z });
  }
  // Arbitrary rotations or nonmatching cell sizes cannot align every cell.
  // Preserve the chosen shape/orientation and snap its nearest central cell.
  const best = candidates.length ? candidates.reduce((a, b) => (a.x - point.x) ** 2 + (a.z - point.z) ** 2 <= (b.x - point.x) ** 2 + (b.z - point.z) ** 2 ? a : b)
    : { x: nearest.x - anchor.x, z: nearest.z - anchor.z };
  return { ...point, ...best };
}
