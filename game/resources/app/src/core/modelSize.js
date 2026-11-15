export function normalizeModelSize(value) {
  if (!value) return null;
  const number = Number(value.value);
  return { axis: ['width', 'depth'].includes(value.axis) ? value.axis : 'height', value: Number.isFinite(number) ? Math.min(50, Math.max(.1, number)) : 1.55 };
}

export function modelFit(bounds, size) {
  const dimensions = { width: bounds.max.x - bounds.min.x, height: bounds.max.y - bounds.min.y, depth: bounds.max.z - bounds.min.z };
  const setting = normalizeModelSize(size);
  if (setting) {
    const extent = dimensions[setting.axis];
    // A flat model has no meaningful height; retain its horizontal footprint.
    return setting.value / Math.max(extent > 1e-6 ? extent : Math.max(dimensions.width, dimensions.depth), 1e-6);
  }
  return Math.min(20, 1.55 / Math.max(dimensions.height, .001), 1.3 / Math.max(dimensions.width, dimensions.depth, .001));
}
