// Pure viewport-space placement. Input rectangles refer to the *projected*
// miniature, so these handles never inherit model/camera rotation.
export function overlayPositions(bounds, viewportWidth, viewportHeight, bottomObstruction = 0) {
  if (!bounds || !Number.isFinite(bounds.minX + bounds.maxX + bounds.minY + bounds.maxY)) return null;
  const { minX, maxX, minY, maxY } = bounds;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  if (maxX < 0 || minX > viewportWidth || maxY < 0 || minY > viewportHeight - bottomObstruction) return null;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const x = clamp(centerX, 100, Math.max(100, viewportWidth - 100));
  const y = clamp(centerY, 93, Math.max(93, viewportHeight - bottomObstruction - 86));
  const horizontal = clamp((maxX-minX)/2 + 16, 46, viewportWidth/2-24);
  const vertical = clamp((maxY-minY)/2 + 22, 46, viewportHeight/2);
  const safeY = value => clamp(value, 72, Math.max(72,viewportHeight-bottomObstruction-24));
  const lower = safeY(y+vertical);
  // Room for six actions and the right-hand tool rail at either edge.
  const rail = viewportWidth <= 760 ? 64 : 90;
  const half = Math.min(114, (viewportWidth - rail) / 2);
  return {
    turn:{x,y:safeY(y-vertical)},
    left:{x:clamp(x-horizontal,23,viewportWidth-23),y},
    right:{x:clamp(x+horizontal,23,viewportWidth-23),y},
    actions:{x:clamp(centerX, half, viewportWidth - rail - half), y:lower},
    scaleLabel:{x,y:safeY(lower-30)}
  };
}
