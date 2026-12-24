import { gridMetrics } from '../grids.js';
import { snapFigureToGrid } from '../core/figureSnap.js';
import { babylon as B } from './engine.js';
import { snapMapTile } from '../core/mapTiles.js';

export class PointerControls {
  constructor(host) {
    this.host = host;
    this.interactionMode = 'select';
    this.draggingId = null;
    this.draggingPointer = null;
    this.rotatingId = null;
    this.rotatingPointer = null;
    this.rotationLastX = 0;
    this.panPointerId = null;
    this.orbitPointerId = null;
    this.cleanups = [];
    this.installControls();
  }

  pointFromClient(clientX, clientY) {
    const rect = this.host.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    if (this.host.is2d) {
      const ray = this.host.scene.createPickingRay(x, y, B.Matrix.Identity(), this.host.scene.activeCamera);
      if (Math.abs(ray.direction.y) < 1e-8) return null;
      const distance = -ray.origin.y / ray.direction.y;
      return distance >= 0 ? ray.origin.add(ray.direction.scale(distance)) : null;
    }
    const hit = this.host.scene.pick(x, y, mesh => mesh.isEnabled() && mesh.isVisible && mesh.metadata?.surface === true);
    return hit?.hit ? hit.pickedPoint : null;
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    this.releasePan();
    this.releaseOrbit();
    if (this.draggingId) this.endDrag();
    if (this.rotatingId) this.endRotate();
  }

  getSurfacePoint() {
    if (this.host.is2d) {
      const rect = this.host.canvas.getBoundingClientRect();
      return this.pointFromClient(rect.left + this.host.scene.pointerX, rect.top + this.host.scene.pointerY);
    }
    const hit = this.host.scene.pick(this.host.scene.pointerX, this.host.scene.pointerY, mesh => mesh.isEnabled() && mesh.isVisible && mesh.metadata?.surface === true);
    return hit?.hit ? hit.pickedPoint : null;
  }

  pickFigure() {
    const maps = this.interactionMode === 'maps';
    const hit = this.host.scene.pick(this.host.scene.pointerX, this.host.scene.pointerY, mesh => !!mesh.metadata?.figureId && mesh.isVisible && mesh.isEnabled()
      && (maps ? !!mesh.metadata.mapTile : !mesh.metadata.mapTile));
    return hit?.hit ? hit.pickedMesh.metadata.figureId : null;
  }

  installControls() {
    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      this.cleanups.push(() => target.removeEventListener(type, handler, options));
    };
    listen(this.host.canvas, 'contextmenu', event => event.preventDefault());
    for (const type of ['mousedown', 'auxclick']) listen(this.host.canvas, type, event => { if (event.button === 1) event.preventDefault(); });
    listen(this.host.canvas, 'pointerdown', e => {
      if (e.button === 1) {
        e.preventDefault();
        if (this.host.camera.inputBlocked || this.host.camera.pointerLocked || this.host.camera.cameraMode !== 'free') return;
        this.releasePan(); this.host.camera.releaseLook(); this.endDrag(); this.endRotate();
        const camera = this.host.camera.freeCamera;
        const ray = camera.getForwardRay();
        const distance = Math.abs(ray.direction.y) > .0001 ? -camera.position.y / ray.direction.y : -1;
        this.orbitPivot = this.pointFromClient(e.clientX, e.clientY)
          || (distance > 0 ? ray.origin.add(ray.direction.scale(distance)) : ray.origin.add(ray.direction.scale(Math.max(2, camera.position.length()))));
        this.orbitPointerId = e.pointerId;
        this.orbitLastX = e.clientX; this.orbitLastY = e.clientY;
        this.host.canvas.setPointerCapture?.(e.pointerId);
        return;
      }
      if (this.host.camera.inputBlocked || this.host.camera.pointerLocked || e.button !== 2) return;
      this.releaseOrbit();
      this.releasePan();
      this.endDrag(); this.endRotate();
      e.preventDefault();
      this.host.camera.lookPointerId = e.pointerId;
      this.host.camera.lookLastX = e.clientX;
      this.host.camera.lookLastY = e.clientY;
      this.host.canvas.setPointerCapture?.(e.pointerId);
    });
    listen(this.host.canvas, 'pointermove', e => {
      if (this.host.camera.inputBlocked || this.host.camera.pointerLocked) return;
      if (e.pointerId === this.orbitPointerId) {
        if (!(e.buttons & 4)) { this.releaseOrbit(); return; }
        this.host.camera.orbitView(e.clientX - this.orbitLastX, e.clientY - this.orbitLastY, this.orbitPivot);
        this.orbitLastX = e.clientX; this.orbitLastY = e.clientY;
        return;
      }
      if (e.pointerId === this.panPointerId && (e.buttons & 1)) {
        this.host.camera.panView(e.clientX - this.panLastX, e.clientY - this.panLastY, this.panDistance);
        this.panLastX = e.clientX; this.panLastY = e.clientY;
        return;
      }
      if (e.pointerId !== this.host.camera.lookPointerId) return;
      const dx = e.clientX - this.host.camera.lookLastX;
      const dy = e.clientY - this.host.camera.lookLastY;
      this.host.camera.lookLastX = e.clientX;
      this.host.camera.lookLastY = e.clientY;
      this.host.camera.rotateView(dx, dy);
    });
    listen(this.host.canvas, 'pointerup', e => {
      if (e.button === 1 && e.pointerId === this.orbitPointerId) this.releaseOrbit();
      if (e.button === 0 && e.pointerId === this.panPointerId) this.releasePan();
      if (e.button === 2 && e.pointerId === this.host.camera.lookPointerId) this.host.camera.releaseLook();
    });
    listen(this.host.canvas, 'pointercancel', e => {
      if (e.pointerId === this.orbitPointerId) this.releaseOrbit();
      if (e.pointerId === this.panPointerId) this.releasePan();
      if (e.pointerId === this.host.camera.lookPointerId) this.host.camera.releaseLook();
    });
    listen(this.host.canvas, 'lostpointercapture', e => { if (e.pointerId === this.orbitPointerId) this.releaseOrbit(); });
    listen(this.host.canvas, 'wheel', e => {
      if (this.host.camera.inputBlocked) return;
      e.preventDefault();
      this.host.camera.zoomView(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.host.canvas.clientHeight : 1), e.clientX, e.clientY);
    }, { passive: false });
    this.lockedMoveHandler = e => {
      if (this.host.camera.pointerLocked && !this.host.camera.inputBlocked) this.host.camera.rotateView(e.movementX || 0, e.movementY || 0);
    };
    listen(document, 'mousemove', this.lockedMoveHandler);
    this.pointerObserver = this.host.scene.onPointerObservable.add(pointer => {
      const e = pointer.event;
      if (this.host.isGame && this.host.camera.cameraMode !== 'free') return;
      if (this.host.camera.inputBlocked || this.host.camera.pointerLocked) return;
      if (this.host.camera.lookPointerId !== null || this.orbitPointerId !== null) return;
      if (this.interactionMode === 'pan' && pointer.type === B.PointerEventTypes.POINTERDOWN && e.button === 0) {
        this.startPan(e); return;
      }
      if (this.interactionMode === 'rotate' && pointer.type === B.PointerEventTypes.POINTERDOWN && e.button === 0) {
        const id = this.pickFigure();
        if (id) {
          this.host.select(id);
          this.rotatingId = id;
          this.rotatingPointer = e.pointerId;
          this.rotationLastX = e.clientX;
          this.host.canvas.setPointerCapture?.(e.pointerId);
        } else this.host.select(null);
      }
      if (['select', 'maps'].includes(this.interactionMode) && pointer.type === B.PointerEventTypes.POINTERDOWN && e.button === 0) {
        const id = this.pickFigure();
        if (id && this.host.callbacks.canTransform?.(id) !== false) {
          this.host.select(id);
          if (this.host.entries.get(id)?.record.locked) return;
          this.draggingId = id;
          this.draggingPointer = e.pointerId;
          const entry = this.host.entries.get(id), point = entry?.isMapTile ? this.pointFromClient(e.clientX, e.clientY) : null;
          this.dragOffset = point ? { x: entry.record.position.x - point.x, z: entry.record.position.z - point.z } : { x: 0, z: 0 };
          this.host.canvas.setPointerCapture?.(e.pointerId);
        } else {
          this.host.select(null);
          this.startPan(e);
        }
      }
      if (pointer.type === B.PointerEventTypes.POINTERMOVE && this.rotatingId) {
        const entry = this.host.models.entries.get(this.rotatingId);
        if (entry) {
          const dx = e.clientX - this.rotationLastX;
          this.rotationLastX = e.clientX;
          if (dx && this.host.models.rotateFigure(this.rotatingId, dx * 0.7)) {
            this.host.callbacks.onRotating?.(entry.record);
          }
        }
      }
      if (pointer.type === B.PointerEventTypes.POINTERMOVE && this.draggingId) {
        const point = this.getSurfacePoint();
        if (!point) return;
        const entry = this.host.models.entries.get(this.draggingId);
        if (!entry) return;
        if (entry.record.locked) { this.endDrag(); return; }
        let { x, z } = point;
        if (entry.isMapTile) {
          const target = { ...point, x: point.x + (this.dragOffset?.x || 0), z: point.z + (this.dragOffset?.z || 0) };
          const snapped = snapMapTile(this.host.config, entry.record, target, [...this.host.entries.values()].map(e => e.record), this.host.camera.flatSpan * 12 / Math.max(1, this.host.canvas.clientHeight));
          x = snapped.x; z = snapped.z;
        } else if (this.host.config.snap) {
          const snapped = snapFigureToGrid(this.host.config, entry.record, point);
          x = snapped.x;
          z = snapped.z;
        } else if (!this.host.is2d) {
          const { width, depth } = gridMetrics(this.host.config);
          x = Math.min(width / 2, Math.max(-width / 2, x));
          z = Math.min(depth / 2, Math.max(-depth / 2, z));
        }
        const y = this.host.is2d ? (entry.record.position.y || 0) : Math.max(0, point.y);
        this.host.transformItem(this.draggingId, { position: { x, y, z } });
        this.host.callbacks.onDragging?.(this.draggingId, entry.record.position);
      }
      if (pointer.type === B.PointerEventTypes.POINTERUP && this.draggingId) this.endDrag();
      if (pointer.type === B.PointerEventTypes.POINTERUP && this.rotatingId) this.endRotate();
    });
    listen(window, 'pointerup', e => {
      if (e.button === 1) this.releaseOrbit();
      if (e.button === 0) { this.releasePan(); if (this.draggingId) this.endDrag(); if (this.rotatingId) this.endRotate(); }
      if (e.button === 2) this.host.camera.releaseLook();
    });
  }

  endRotate() {
    if (!this.rotatingId) return;
    const id = this.rotatingId;
    this.rotatingId = null;
    if (this.rotatingPointer !== null && this.host.canvas.hasPointerCapture?.(this.rotatingPointer)) this.host.canvas.releasePointerCapture(this.rotatingPointer);
    this.rotatingPointer = null;
    this.host.callbacks.onRotateEnd?.(id);
  }

  endDrag() {
    if (!this.draggingId) return;
    const entry = this.host.models.entries.get(this.draggingId);
    const id = this.draggingId;
    this.draggingId = null;
    if (this.draggingPointer !== null && this.host.canvas.hasPointerCapture?.(this.draggingPointer)) {
      this.host.canvas.releasePointerCapture(this.draggingPointer);
    }
    this.draggingPointer = null;
    if (entry) this.host.callbacks.onMoveEnd?.(id, { ...entry.record.position });
  }

  dispose() {
    this.host.camera.clearMovement(true);
    this.host.camera.releaseLook();
    if (document.pointerLockElement === this.host.canvas) document.exitPointerLock?.();
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups = [];
    this.host.scene.onPointerObservable.remove(this.pointerObserver);
  }

  startPan(event) {
    if (this.host.camera.cameraMode !== 'free') return;
    const camera = this.host.camera.freeCamera;
    const hit = this.pointFromClient(event.clientX, event.clientY);
    this.panDistance = hit ? B.Vector3.Distance(camera.position, hit) : Math.max(2, camera.position.length());
    this.panPointerId = event.pointerId;
    this.panLastX = event.clientX; this.panLastY = event.clientY;
    this.host.canvas.setPointerCapture?.(event.pointerId);
  }

  releasePan() {
    if (this.panPointerId !== null && this.host.canvas.hasPointerCapture?.(this.panPointerId)) this.host.canvas.releasePointerCapture(this.panPointerId);
    this.panPointerId = null;
  }

  releaseOrbit() {
    const pointer = this.orbitPointerId;
    this.orbitPointerId = null;
    this.orbitPivot = null;
    if (pointer !== null && this.host.canvas.hasPointerCapture?.(pointer)) this.host.canvas.releasePointerCapture(pointer);
  }
}
