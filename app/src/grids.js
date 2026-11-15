// Grid coordinates are in world units. Babylon horizontal plane = X/Z.
// Legacy 3D cells use one world unit. In 2D their size/phase are independent
// of map bounds; the same pointy-top odd-row lattice continues across the table.
export function gridCellSize(spec) { return spec.perspective === '2d' ? Math.max(.05, Math.min(20, Number(spec.cellSize) || 1)) : 1; }
export function gridOrigin(spec) {
  const m = gridMetrics(spec), size = gridCellSize(spec);
  return { x: -m.width / 2 + (Number(spec.gridOffsetX) || 0) + (spec.grid === 'hex' ? size / 2 : 0),
    z: -m.depth / 2 + (Number(spec.gridOffsetZ) || 0) + (spec.grid === 'hex' ? size / Math.sqrt(3) : 0) };
}
export function gridMetrics(spec) {
  const cols = Math.max(2, Math.round(spec.cols));
  const rows = Math.max(2, Math.round(spec.rows));
  if (spec.perspective === '2d' && spec.mapWidth && spec.mapHeight) return {
    cols, rows, radius: spec.grid === 'hex' ? 1 / Math.sqrt(3) : 0, width: spec.mapWidth, depth: spec.mapHeight,
  };
  if (spec.grid === 'hex') {
    const radius = 1 / Math.sqrt(3);
    return {
      cols, rows, radius,
      width: cols + 0.5,
      depth: radius * (2 + (rows - 1) * 1.5),
    };
  }
  return { cols, rows, radius: 0, width: cols, depth: rows };
}

export function cellCenter(spec, col, row) {
  const m = gridMetrics(spec);
  if (spec.perspective === '2d') {
    const origin = gridOrigin(spec), size = gridCellSize(spec);
    const odd = ((row % 2) + 2) % 2;
    return spec.grid === 'hex' ? { x: origin.x + (col + odd / 2) * size, z: origin.z + row * Math.sqrt(3) / 2 * size }
      : { x: origin.x + (col + .5) * size, z: origin.z + (row + .5) * size };
  }
  if (spec.grid === 'hex') {
    return {
      x: -m.width / 2 + 0.5 + col + (row % 2 ? 0.5 : 0),
      z: -m.depth / 2 + m.radius + row * 1.5 * m.radius,
    };
  }
  return {
    x: -m.width / 2 + col + 0.5,
    z: -m.depth / 2 + row + 0.5,
  };
}

export function nearestCell(spec, x, z) {
  if (spec.perspective === '2d') {
    const origin = gridOrigin(spec), size = gridCellSize(spec);
    if (spec.grid !== 'hex') {
      const col = Math.floor((x - origin.x) / size), row = Math.floor((z - origin.z) / size);
      return { ...cellCenter(spec, col, row), col, row };
    }
    const rough = Math.round((z - origin.z) / (size * Math.sqrt(3) / 2));
    let nearest, best = Infinity;
    for (let row = rough - 1; row <= rough + 1; row++) {
      const odd = ((row % 2) + 2) % 2, col = Math.round((x - origin.x) / size - odd / 2);
      const center = cellCenter(spec, col, row), distance = (center.x - x) ** 2 + (center.z - z) ** 2;
      if (distance < best) { best = distance; nearest = { ...center, col, row }; }
    }
    return nearest;
  }
  const m = gridMetrics(spec);
  if (spec.grid !== 'hex') {
    const col = Math.min(m.cols - 1, Math.max(0, Math.floor(x + m.width / 2)));
    const row = Math.min(m.rows - 1, Math.max(0, Math.floor(z + m.depth / 2)));
    return { ...cellCenter(spec, col, row), col, row };
  }

  // Check nearest candidate cells: offset-row coordinates mean naive rounding
  // by a single axis can select the wrong hex near a diagonal edge.
  const roughRow = Math.round((z + m.depth / 2 - m.radius) / (1.5 * m.radius));
  let nearest = null;
  let bestDistance = Infinity;
  for (let row = Math.max(0, roughRow - 2); row <= Math.min(m.rows - 1, roughRow + 2); row++) {
    const roughCol = Math.round(x + m.width / 2 - 0.5 - (row % 2 ? 0.5 : 0));
    for (let col = Math.max(0, roughCol - 2); col <= Math.min(m.cols - 1, roughCol + 2); col++) {
      const center = cellCenter(spec, col, row);
      const distance = (center.x - x) ** 2 + (center.z - z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = { ...center, col, row };
      }
    }
  }
  return nearest || { ...cellCenter(spec, 0, 0), col: 0, row: 0 };
}

export function makeGridLines(spec, Vector3) {
  const m = gridMetrics(spec);
  const lines = [];
  const y = 0.016;
  if (spec.grid === 'square') {
    for (let c = 0; c <= m.cols; c++) {
      const x = c - m.width / 2;
      lines.push([new Vector3(x, y, -m.depth / 2), new Vector3(x, y, m.depth / 2)]);
    }
    for (let r = 0; r <= m.rows; r++) {
      const z = r - m.depth / 2;
      lines.push([new Vector3(-m.width / 2, y, z), new Vector3(m.width / 2, y, z)]);
    }
  } else {
    for (let row = 0; row < m.rows; row++) {
      for (let col = 0; col < m.cols; col++) {
        const center = cellCenter(spec, col, row);
        const points = [];
        for (let i = 0; i < 6; i++) {
          const theta = (60 * i - 30) * Math.PI / 180;
          points.push(new Vector3(center.x + m.radius * Math.cos(theta), y, center.z + m.radius * Math.sin(theta)));
        }
        for (let i = 0; i < 6; i++) {
          lines.push([points[i], points[(i + 1) % 6]]);
        }
      }
    }
  }
  return lines;
}
