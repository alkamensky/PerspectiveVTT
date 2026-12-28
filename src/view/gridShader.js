import { gridCellSize, gridOrigin } from '../grids.js';

// XY is the world-space phase, Z is the pitch, W selects the pointy-top grid.
// Offset settings belong only to flat maps. 3D snapping always starts at cell (0,0).
export function gridParameters(config) {
  const flat = config.perspective === '2d';
  const origin = gridOrigin(flat ? config : { ...config, gridOffsetX: 0, gridOffsetZ: 0 });
  return [origin.x, origin.z, gridCellSize(config), config.grid === 'hex' ? 1 : 0];
}

// Return unpremultiplied colour and coverage. Derivatives of the *unwrapped*
// coordinates give each edge a constant width in pixels, even in perspective.
export const gridShader = `
float pvttPixelDistance(float gap, vec2 axis, vec2 dx, vec2 dy) {
  float rate = length(vec2(dot(axis, dx), dot(axis, dy)));
  return gap / max(rate, .000001);
}
vec2 pvttHexOffset(vec2 p, float parity, vec2 limit) {
  const vec2 period = vec2(1., 1.732050808);
  vec2 index = floor((p - parity * period * .5) / period + .5);
  if (limit.x > 0.) {
    index = clamp(index, vec2(0.), vec2(limit.x - 1., floor((limit.y - 1. - parity) * .5)));
  }
  return p - (index + parity * .5) * period;
}
vec4 pvttGrid(vec2 xz, vec4 spec, vec2 limit) {
  vec2 p = (xz - spec.xy) / spec.z;
  vec2 dx = dFdx(p), dy = dFdy(p);
  float pixels = inversesqrt(max(max(dot(dx,dx), dot(dy,dy)), .00000001));
  float distancePx;
  if (spec.w > .5) {
    vec2 a = pvttHexOffset(p, 0., limit);
    vec2 b = pvttHexOffset(p, 1., limit);
    vec2 q = dot(a,a) < dot(b,b) ? a : b;
    const vec2 n = vec2(.5, .866025404);
    const vec2 m = vec2(.5, -.866025404);
    float d0 = pvttPixelDistance(.5 - abs(q.x), vec2(1.,0.), dx, dy);
    float d1 = pvttPixelDistance(.5 - abs(dot(q,n)), n, dx, dy);
    float d2 = pvttPixelDistance(.5 - abs(dot(q,m)), m, dx, dy);
    distancePx = abs(min(d0, min(d1,d2)));
  } else {
    vec2 gap = .5 - abs(fract(p) - .5);
    vec2 dist = gap / max(sqrt(dx * dx + dy * dy), vec2(.000001));
    distancePx = min(dist.x, dist.y);
    if (limit.x > 0. && (any(lessThan(p, vec2(0.))) || any(greaterThan(p, limit)))) return vec4(0.);
  }
  // White core for dark surfaces, navy keyline for snow, sand and untextured maps.
  float width = mix(.55, 1., smoothstep(8., 33., pixels));
  float d = distancePx / width;
  float core = 1. - smoothstep(.35, 1.27, d);
  float rim = .74 * (1. - smoothstep(1.18, 2.12, d));
  float halo = .22 * (1. - smoothstep(1.5, 3.7, d));
  vec3 light = vec3(.91, .99, 1.);
  vec3 dark = vec3(.025, .09, .16);
  vec3 rgb = mix(mix(vec3(.39,.89,1.), dark, smoothstep(.0,.48,rim)), light, core);
  return vec4(rgb, max(core, max(rim,halo)) * smoothstep(3., 8., pixels));
}`;
