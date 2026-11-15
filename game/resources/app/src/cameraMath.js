// Pure camera and tabletop movement helpers. Coordinates: Y is up, +Z is forward.
export const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
export const wrapDegrees = value => ((value % 360) + 360) % 360;
export const wrapRadians = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Integrate a smoothstep ramp exactly, so acceleration does not depend on FPS.
export function movementRamp(elapsed, dt, duration = .3) {
  const integral = time => {
    const u = clamp(time / duration, 0, 1);
    return duration * (u ** 3 - .5 * u ** 4) + Math.max(0, time - duration);
  };
  return { elapsed: Math.min(duration, elapsed + dt), step: integral(elapsed + dt) - integral(elapsed) };
}

export function movementAxes(keys) {
  const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
  const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const length = Math.hypot(forward, right);
  return length ? { forward: forward / length, right: right / length } : { forward: 0, right: 0 };
}

export function moveOnPlane(x, z, yaw, forward, right, distance) {
  return {
    x: x + (Math.sin(yaw) * forward + Math.cos(yaw) * right) * distance,
    z: z + (Math.cos(yaw) * forward - Math.sin(yaw) * right) * distance,
  };
}

/**
 * Spectator flight with Y as the vertical axis and +Z as zero-yaw forward.
 * "level": WASD stays horizontal, regardless of pitch.
 * "look": W/S follow camera sight including pitch; A/D strafe horizontally.
 * Q/E always descend/ascend along the world's vertical axis.
 * A positive camera pitch looks DOWN (Babylon FreeCamera convention).
 * The caller provides already normalized planar WASD axes.
 */
export function moveSpectator(position, yaw, pitch, forward, right, ascend, distance, mode = 'level') {
  const followLook = mode === 'look';
  const horizontalForward = followLook ? forward * Math.cos(pitch) : forward;
  const horizontal = moveOnPlane(position.x, position.z, yaw, horizontalForward, right, distance);
  return {
    x: horizontal.x,
    y: position.y + (ascend - (followLook ? forward * Math.sin(pitch) : 0)) * distance,
    z: horizontal.z,
  };
}
