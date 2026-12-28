import { gridMetrics } from '../grids.js';
import { snapFigureToGrid } from '../core/figureSnap.js';
import { clamp, wrapDegrees, wrapRadians, movementAxes, movementRamp, moveOnPlane, moveSpectator } from '../cameraMath.js';
import { babylon as B } from './engine.js';
import { mapBounds } from '../core/mapTiles.js';
import { isAvatar } from '../core/project.js';

export class CameraController {
  constructor(host) {
    this.host = host;
    // One camera for both tabletop panning/zoom and keyboard flight. All input is ours.
    this.freeCamera = new B.FreeCamera('spectator', new B.Vector3(0, 8, -14), this.host.scene);
    this.freeCamera.minZ = 0.05;
    this.freeCamera.fov = 0.90;
    this.flatCamera = new B.FreeCamera('flat-table', new B.Vector3(0, 100, 0), host.scene);
    this.flatCamera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
    this.flatCamera.rotation.x = Math.PI / 2;
    // Looking straight down (-Y), use map north (+Z) as screen up. World up is parallel to the view.
    this.flatCamera.upVector.set(0, 0, 1);
    this.flatCamera.minZ = .1; this.flatCamera.maxZ = 2000;
    this.flatSpan = 20;
    this.host.scene.activeCamera = this.freeCamera;
    this.cameraMode = 'free';
    this.freeYaw = 0;
    this.freePitch = 0.18;
    this.followYaw = 0;
    this.followPitch = 0.12;
    this.followDistance = 4.2;
    this.followTargetId = null;
    this.observerSpeed = 15;
    this.followSpeed = 7.75;
    this.movementElapsed = 0;
    // A user preference, not scene data: switching maps must not reset flight controls.
    // Use a safe fallback when storage is unavailable (private mode/restricted browser).
    try {
      this.observerFlightMode = localStorage.getItem('hollowtable-observer-flight') === 'level' ? 'level' : 'look';
    } catch { this.observerFlightMode = 'look'; }
    this.keysDown = new Set();
    this.lookPointerId = null;
    this.lookLastX = 0;
    this.lookLastY = 0;
    this.pointerLocked = false;
    this.inputBlocked = false;
    this.movedFollow = false;
    this.changedFollowRotation = false;

  }

  cameraInfo() {
    return { mode: this.cameraMode, followId: this.followTargetId,
      followName: this.host.models.entries.get(this.followTargetId)?.record.name || null,
      pointerLocked: this.pointerLocked, speed: this.observerSpeed,
      observerFlightMode: this.observerFlightMode, perspective: this.host.config.perspective };
  }

  applyPerspective() {
    if (this.host.is2d) {
      this.clearMovement(true); this.releaseLook();
      if (document.pointerLockElement === this.host.canvas) document.exitPointerLock?.();
      this.cameraMode = 'free'; this.followTargetId = null;
      this.host.scene.activeCamera = this.flatCamera;
      this.updateFlatBounds();
    } else this.host.scene.activeCamera = this.freeCamera;
  }

  updateFlatBounds() {
    const aspect = Math.max(.1, (this.host.canvas.clientWidth || 800) / (this.host.canvas.clientHeight || 600));
    this.flatCamera.orthoLeft = -this.flatSpan * aspect / 2; this.flatCamera.orthoRight = this.flatSpan * aspect / 2;
    this.flatCamera.orthoTop = this.flatSpan / 2; this.flatCamera.orthoBottom = -this.flatSpan / 2;
  }

  setObserverFlightMode(mode) {
    if (mode !== 'level' && mode !== 'look') return false;
    this.observerFlightMode = mode;
    try { localStorage.setItem('hollowtable-observer-flight', mode); } catch { /* preference remains in memory */ }
    this.host.callbacks.onCameraState?.(this.cameraInfo());
    return true;
  }

  cameraPositionBeforeChange() {
    return this.host.scene.activeCamera?.position.clone() || new B.Vector3(0, 8, -14);
  }

  setCameraMode(mode, targetId = null) {
    if (this.host.is2d) return mode === 'free' || mode === 'orbit';
    if (mode === 'orbit') mode = 'free'; // Compatibility with older callers.
    if (!['free', 'follow'].includes(mode) && !(mode === 'cinematic' && this.host.isGame)) return false;
    if (mode === 'follow' && !this.host.models.entries.has(targetId)) return false;
    if (mode === 'follow' && this.host.isGame && !isAvatar(this.host.entries.get(targetId).record)) return false;
    if (mode === this.cameraMode && (mode !== 'follow' || targetId === this.followTargetId)) return true;
    const oldPosition = this.cameraPositionBeforeChange();
    const previous = this.host.entries.get(this.followTargetId);
    const direction = this.freeCamera.getForwardRay().direction.clone();
    this.clearMovement(true);
    this.releaseLook();
    if (document.pointerLockElement === this.host.canvas) document.exitPointerLock?.();
    this.cameraMode = mode;
    this.followTargetId = mode === 'follow' ? targetId : null;
    if (this.host.isGame && previous) previous.root.setEnabled(previous.record.visible || this.host.callbacks.role === 'gm');
    this.host.scene.activeCamera = this.freeCamera;
    if (mode === 'free') {
      if (this.host.isGame && previous) this.fitCamera();
      else {
        this.freeCamera.position.copyFrom(oldPosition);
        this.freeYaw = Math.atan2(direction.x, direction.z);
        this.freePitch = -Math.asin(clamp(direction.y, -1, 1));
        this.freeCamera.rotation.set(this.freePitch, this.freeYaw, 0);
      }
    } else if (mode === 'cinematic') {
      this.host.select(null);
      this.flyoverTime = 0;
      this.updateFlyover();
    } else {
      const figure = this.host.models.entries.get(targetId);
      this.host.models.confirmMotion(targetId);
      this.followYaw = (figure.record.rotation || 0) * Math.PI / 180;
      this.followPitch = this.host.isGame ? 0 : 0.12;
      if (this.host.isGame) figure.root.setEnabled(false);
      this.updateFollowCamera();
      this.host.select(this.host.isGame ? null : targetId);
    }
    this.host.callbacks.onCameraState?.(this.cameraInfo());
    return true;
  }

  attachToSelected() { return this.host.selectedId ? this.setCameraMode('follow', this.host.selectedId) : false; }

  returnToTable() {
    const changed = this.cameraMode !== 'free';
    if (changed) this.setCameraMode('free');
    this.clearMovement(true);
    this.releaseLook();
    if (document.pointerLockElement === this.host.canvas) document.exitPointerLock?.();
    return changed;
  }

  async requestMouseLock() {
    if (this.host.is2d) return false;
    try { await this.host.canvas.requestPointerLock(); return true; }
    catch (error) { this.host.callbacks.onError?.('Не удалось захватить курсор: ' + error.message); return false; }
  }

  setInputBlocked(blocked) {
    this.inputBlocked = !!blocked;
    if (blocked) {
      this.clearMovement(true);
      this.releaseLook();
      this.host.input?.endDrag();
      this.host.input?.endRotate();
      if (document.pointerLockElement === this.host.canvas) document.exitPointerLock?.();
    }
  }

  handleKey(e, isDown) {
    if (this.cameraMode === 'cinematic') return false;
    const code = e.code;
    if (this.host.is2d && ['KeyQ', 'KeyE'].includes(code)) return false;
    if (!['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(code)) return false;
    if (!isDown) {
      const wasPressed = this.keysDown.delete(code);
      if (!this.hasTranslationInput()) this.movementElapsed = 0;
      if (this.cameraMode === 'follow' && !this.hasPlanarMovement() && !this.keysDown.has('KeyQ') && !this.keysDown.has('KeyE')) this.finalizeFollowMovement();
      return wasPressed;
    }
    if (this.inputBlocked || e.ctrlKey || e.altKey || e.metaKey) return false;
    this.keysDown.add(code);
    if (!this.hasTranslationInput()) this.movementElapsed = 0;
    return true;
  }

  hasPlanarMovement() {
    return movementAxes(this.keysDown).forward !== 0 || movementAxes(this.keysDown).right !== 0;
  }

  hasTranslationInput() {
    return this.hasPlanarMovement() || (this.cameraMode === 'free' && this.keysDown.has('KeyE') !== this.keysDown.has('KeyQ'));
  }

  clearMovement(finalize = false) {
    if (finalize) this.finalizeFollowMovement();
    this.keysDown.clear();
    this.movementElapsed = 0;
    this.host.input?.releasePan();
    this.host.input?.releaseOrbit();
  }

  finalizeFollowMovement() {
    if (this.cameraMode !== 'follow' || !this.followTargetId) return;
    const entry = this.host.models.entries.get(this.followTargetId);
    if (!entry) return;
    if ((this.movedFollow || this.changedFollowRotation) && this.host.config.snap) {
      const { x, z } = snapFigureToGrid(this.host.config, entry.record, entry.record.position);
      this.host.transformItem(this.followTargetId, { position: { ...entry.record.position, x, z } });
    }
    if (this.movedFollow || this.changedFollowRotation) {
      this.host.callbacks.onTransformEnd?.(this.followTargetId);
    }
    this.movedFollow = false;
    this.changedFollowRotation = false;
  }

  rotateView(dx, dy) {
    if (this.host.is2d) { this.panView(dx, dy); return; }
    if (this.cameraMode === 'free') {
      this.freeYaw = wrapRadians(this.freeYaw + dx * 0.0035);
      this.freePitch = clamp(this.freePitch + dy * 0.0032, -1.45, 1.45);
      this.freeCamera.rotation.set(this.freePitch, this.freeYaw, 0);
    } else if (this.cameraMode === 'follow') {
      const entry = this.host.models.entries.get(this.followTargetId);
      if (!entry) { this.setCameraMode('free'); return; }
      this.followYaw = wrapRadians(this.followYaw + dx * 0.0035);
      this.followPitch = clamp(this.followPitch + dy * 0.0027, this.host.isGame ? -1.4 : -0.65, this.host.isGame ? 1.4 : 0.78);
      this.host.transformItem(this.followTargetId, { rotation: wrapDegrees(this.followYaw * 180 / Math.PI) });
      this.changedFollowRotation = true;
      this.host.callbacks.onFollowTransform?.(entry.record, false);
      this.updateFollowCamera();
    }
  }

  updateFollowCamera() {
    const entry = this.host.models.entries.get(this.followTargetId);
    if (!entry) return;
    const root = entry.root.position;
    if (this.host.isGame) {
      const eyes = ((entry.bodySize?.height || 1.55) * .9 + entry.miniature.position.y) * entry.record.scale;
      this.freeCamera.position.set(root.x, root.y + Math.max(.1, eyes), root.z);
      this.freeCamera.rotation.set(this.followPitch, this.followYaw, 0);
      return;
    }
    const forward = new B.Vector3(Math.sin(this.followYaw), 0, Math.cos(this.followYaw));
    const height = Math.max(1, (entry.bodySize?.height || 1.5) * (entry.record.scale || 1)) + (entry.miniature?.position.y || 0) * (entry.record.scale || 1);
    const distance = this.followDistance * Math.max(0.7, entry.record.scale || 1);
    const eye = root.add(new B.Vector3(0, height + distance * 0.28, 0))
      .subtract(forward.scale(distance));
    const aim = root.add(new B.Vector3(0, height - this.followPitch * 3.0, 0))
      .add(forward.scale(2.2));
    this.freeCamera.position.copyFrom(eye);
    this.freeCamera.setTarget(aim);
  }

  updateFlyover() {
    const { width, depth } = gridMetrics(this.host.config);
    const angle = this.flyoverTime * Math.PI / 24;
    const radius = Math.max(width, depth) * (.8 + .15 * Math.cos(angle));
    this.freeCamera.position.set(radius * Math.sin(angle), radius * (.5 + .18 * Math.cos(angle)), -radius * Math.cos(angle));
    this.freeCamera.setTarget(new B.Vector3(0, Math.min(1, radius * .12), 0));
  }

  tickCamera(dt) {
    if (this.cameraMode === 'cinematic') {
      this.flyoverTime += dt;
      this.updateFlyover();
      return;
    }
    if (this.host.is2d) {
      if (!this.inputBlocked) {
        const axes = movementAxes(this.keysDown), speed = this.flatSpan * dt * .8;
        this.flatCamera.position.x += axes.right * speed;
        this.flatCamera.position.z += axes.forward * speed;
      }
      return;
    }
    if (this.cameraMode === 'follow' && !this.host.models.entries.has(this.followTargetId)) {
      this.setCameraMode('free'); return;
    }
    if (!this.inputBlocked) {
      const axes = movementAxes(this.keysDown);
      const accelerate = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight') ? 2.7 : 1;
      const ramp = this.hasTranslationInput() ? movementRamp(this.movementElapsed, dt) : { elapsed: 0, step: 0 };
      this.movementElapsed = ramp.elapsed;
      if (this.cameraMode === 'free') {
        const step = this.observerSpeed * ramp.step * accelerate;
        const ascend = Number(this.keysDown.has('KeyE')) - Number(this.keysDown.has('KeyQ'));
        const next = moveSpectator(this.freeCamera.position, this.freeYaw, this.freePitch,
          axes.forward, axes.right, ascend, step, this.observerFlightMode);
        this.freeCamera.position.set(next.x, clamp(next.y, 0.3, 1000), next.z);
      } else {
        const entry = this.host.models.entries.get(this.followTargetId);
        const turn = Number(this.keysDown.has('KeyE')) - Number(this.keysDown.has('KeyQ'));
        if (entry && turn) {
          this.followYaw = wrapRadians(this.followYaw + turn * 1.65 * dt * accelerate);
          this.host.transformItem(this.followTargetId, { rotation: wrapDegrees(this.followYaw * 180 / Math.PI) });
          this.changedFollowRotation = true;
          this.host.callbacks.onFollowTransform?.(entry.record, false);
        }
        if (entry && !entry.record.locked && (axes.forward || axes.right)) {
          const step = (this.host.isGame ? 2 : this.followSpeed) * ramp.step * accelerate;
          const { width, depth } = gridMetrics(this.host.config);
          const { x, z } = moveOnPlane(entry.record.position.x, entry.record.position.z, this.followYaw, axes.forward, axes.right, step);
          this.host.transformItem(this.followTargetId, { position: { ...entry.record.position, x: clamp(x, -width / 2, width / 2), z: clamp(z, -depth / 2, depth / 2) } });
          this.movedFollow = true;
          this.host.callbacks.onFollowTransform?.(entry.record, false);
        }
      }
    }
    if (this.cameraMode === 'follow') this.updateFollowCamera();
  }

  releaseLook() {
    if (this.lookPointerId !== null && this.host.canvas.hasPointerCapture?.(this.lookPointerId)) {
      this.host.canvas.releasePointerCapture(this.lookPointerId);
    }
    this.lookPointerId = null;
    if (this.changedFollowRotation && !this.hasPlanarMovement()) this.finalizeFollowMovement();
  }

  fitCamera() {
    if (this.host.is2d) {
      const bounds = mapBounds(this.host.config, [...this.host.entries.values()].map(e => e.record));
      const width = bounds.maxX - bounds.minX, depth = bounds.maxZ - bounds.minZ;
      const aspect = (this.host.canvas.clientWidth || 800) / (this.host.canvas.clientHeight || 600);
      this.flatSpan = Math.max(depth * 1.15, width / aspect * 1.15, 2);
      this.flatCamera.position.set((bounds.minX + bounds.maxX) / 2, 100, (bounds.minZ + bounds.maxZ) / 2); this.updateFlatBounds(); return;
    }
    if (this.cameraMode !== 'free') this.setCameraMode('free');
    const { width, depth } = gridMetrics(this.host.config);
    const distance = Math.max(width, depth) * 1.4 + 5;
    const alpha = -Math.PI / 2.9, beta = 0.95;
    this.freeCamera.position.set(distance * Math.cos(alpha) * Math.sin(beta), distance * Math.cos(beta), distance * Math.sin(alpha) * Math.sin(beta));
    this.freeCamera.setTarget(B.Vector3.Zero());
    this.freeYaw = this.freeCamera.rotation.y;
    this.freePitch = this.freeCamera.rotation.x;
  }

  panView(dx, dy, distance) {
    if (this.cameraMode !== 'free' || this.inputBlocked) return;
    if (this.host.is2d) {
      const scale = this.flatSpan / Math.max(1, this.host.canvas.clientHeight);
      this.flatCamera.position.x -= dx * scale; this.flatCamera.position.z += dy * scale; return;
    }
    const height = this.host.canvas.clientHeight || this.host.canvas.getBoundingClientRect().height;
    const scale = 2 * Math.max(1, distance) * Math.tan(this.freeCamera.fov / 2) / Math.max(1, height);
    const right = new B.Vector3(Math.cos(this.freeYaw), 0, -Math.sin(this.freeYaw));
    const up = new B.Vector3(Math.sin(this.freeYaw) * Math.sin(this.freePitch), Math.cos(this.freePitch), Math.cos(this.freeYaw) * Math.sin(this.freePitch));
    this.freeCamera.position.addInPlace(right.scale(-dx * scale)).addInPlace(up.scale(dy * scale));
    this.freeCamera.position.y = Math.max(0.3, this.freeCamera.position.y);
  }

  orbitView(dx, dy, pivot) {
    if (this.host.is2d) { this.panView(dx, dy); return; }
    if (this.cameraMode !== 'free' || this.inputBlocked) return;
    const offset = this.freeCamera.position.subtract(pivot);
    const radius = Math.max(.1, offset.length());
    const alpha = Math.atan2(offset.z, offset.x) - dx * .005;
    const maxBeta = Math.acos(clamp((.3 - pivot.y) / radius, -1, 1));
    const beta = clamp(Math.acos(clamp(offset.y / radius, -1, 1)) - dy * .005, .02, Math.max(.02, Math.min(Math.PI - .02, maxBeta)));
    this.freeCamera.position.set(pivot.x + radius * Math.cos(alpha) * Math.sin(beta),
      pivot.y + radius * Math.cos(beta), pivot.z + radius * Math.sin(alpha) * Math.sin(beta));
    this.freeCamera.setTarget(pivot);
    this.freeYaw = this.freeCamera.rotation.y;
    this.freePitch = this.freeCamera.rotation.x;
  }

  zoomView(deltaY, clientX, clientY) {
    if (this.host.isGame && this.cameraMode !== 'free') return;
    if (this.inputBlocked || !deltaY) return;
    if (this.host.is2d) {
      const rect = this.host.canvas.getBoundingClientRect(), aspect = rect.width / Math.max(1, rect.height);
      const nx = Number.isFinite(clientX) ? (clientX - rect.left) / rect.width - .5 : 0;
      const nz = Number.isFinite(clientY) ? .5 - (clientY - rect.top) / rect.height : 0;
      const next = clamp(this.flatSpan * Math.exp(clamp(deltaY, -500, 500) * .0015), 1, 2048);
      this.flatCamera.position.x += nx * (this.flatSpan - next) * aspect;
      this.flatCamera.position.z += nz * (this.flatSpan - next);
      this.flatSpan = next; this.updateFlatBounds(); return;
    }
    if (this.cameraMode === 'follow') {
      this.followDistance = clamp(this.followDistance * Math.exp(clamp(deltaY, -500, 500) * 0.001), 1.8, 12);
      this.updateFollowCamera();
      return;
    }
    const distance = this.freeCamera.position.length();
    const step = clamp(distance * 0.12, 0.25, 20) * clamp(-deltaY / 100, -4, 4);
    const next = moveSpectator(this.freeCamera.position, this.freeYaw, this.freePitch, 1, 0, 0, step, 'look');
    this.freeCamera.position.set(next.x, Math.max(0.3, next.y), next.z);
  }

}
