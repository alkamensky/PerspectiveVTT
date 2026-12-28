// A continuous virtual detent: a short flat shelf with smooth shoulders.
// Moving further always leaves the shelf; this never rounds the final value.
export function softDetent(value, step, hold = step * .1) {
  const target = Math.round(value / step) * step, distance = value - target;
  const half = step / 2, t = Math.abs(distance);
  if (t <= hold) return target;
  const u = (t - hold) / (half - hold);
  const shoulder = half * (-2*u*u*u + 3*u*u) + (half-hold) * (u*u*u-u*u);
  return target + Math.sign(distance) * shoulder;
}
export const ROTATION_INTERVAL = 30;
const ROTATION_CURVE = 2.5;

// Each half interval eases towards its stop. At .38°/px the steepest slope
// is .95°/px, so even midway between stops no whole degree is skipped.
function rotationCurve(angle, exponent) {
  const half = ROTATION_INTERVAL / 2;
  const target = Math.round(angle / ROTATION_INTERVAL) * ROTATION_INTERVAL;
  const offset = (angle - target) / half;
  return target + Math.sign(offset) * half * Math.abs(offset) ** exponent;
}

export function dragRotation(original, pixels) {
  // Undo the curve at grab time so a second drag starts at the displayed
  // angle without pulling it a second time or losing the nearby stop.
  const start = rotationCurve(Math.round(original), 1 / ROTATION_CURVE);
  const value = Math.round(rotationCurve(start + pixels * .38, ROTATION_CURVE));
  return (value % 360 + 360) % 360;
}
function anchored(original, raw, magnetic, startMagnetic, delta) {
  if (!delta) return original;
  if (Math.abs(startMagnetic-original)<1e-8) return magnetic;
  if ((startMagnetic-original)*delta < 0) return delta>0 ? Math.max(original,magnetic) : Math.min(original,magnetic);
  return raw+(magnetic-raw)*Math.min(1,Math.abs(delta)/5);
}
export function dragScale(original, outwardPixels) {
  const raw = Math.max(.1, Math.min(20, original * Math.exp(outwardPixels * .006)));
  const magnetic = softDetent(raw, raw < 1 ? .1 : .25);
  return Math.max(.1, Math.min(20, anchored(original,raw,magnetic,softDetent(original,original<1?.1:.25),outwardPixels)));
}
