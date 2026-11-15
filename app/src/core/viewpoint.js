const vector = value => value && ['x', 'y', 'z'].every(axis => typeof value[axis] === 'number' && Number.isFinite(value[axis]) && Math.abs(value[axis]) <= 1e6);
const copyVector = value => ({ x: value.x, y: value.y, z: value.z });

export function normalizeViewpoint(value) {
  if (!value || !['2d', '3d'].includes(value.perspective) || !vector(value.position)) return null;
  if (value.perspective === '2d') {
    if (typeof value.span !== 'number' || !Number.isFinite(value.span) || value.span < 1 || value.span > 2048) return null;
    return { perspective: '2d', position: copyVector(value.position), span: value.span };
  }
  if (!vector(value.rotation)) return null;
  return { perspective: '3d', position: copyVector(value.position), rotation: copyVector(value.rotation) };
}

export function sceneViewKey(project) {
  const scene = project.scenes.find(s => s.id === project.activeId);
  return `${project.activeId}:${scene?.config.perspective === '2d' ? '2d' : '3d'}`;
}
