import { DEFAULT_CONFIG } from './core/project.js';
import { clamp } from './cameraMath.js';
import { babylon as B } from './view/engine.js';
import { CameraController } from './view/camera.js';
import { BoardView } from './view/board.js';
import { ModelView } from './view/models.js';
import { PointerControls } from './view/input.js';
import { SpaceEnvironment } from './view/environment.js';
import { tileBounds } from './core/mapTiles.js';

// Public facade. Components own rendering/input state; application commands own project data.
export class VTTView {
  constructor(canvas, callbacks = {}) {
    if (!B) throw new Error('Babylon.js не загрузился. Проверь интернет-соединение и обнови страницу.');
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.engine = new B.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true }, true);
    this.scene = new B.Scene(this.engine);
    this.scene.clearColor = new B.Color4(0.055, 0.075, 0.11, 1);
    this.scene.ambientColor = new B.Color3(0.35, 0.38, 0.45);
    this.scene.imageProcessingConfiguration.contrast = 1.12;
    this.scene.imageProcessingConfiguration.exposure = 1.06;

    const ambient = new B.HemisphericLight('ambient', new B.Vector3(0, 1, 0), this.scene);
    ambient.intensity = 1.15;
    ambient.diffuse = new B.Color3(0.83, 0.88, 1);
    const sun = new B.DirectionalLight('studio', new B.Vector3(-0.55, -1, 0.25), this.scene);
    sun.intensity = 1.25;
    sun.position = new B.Vector3(18, 30, -13);

    this.config = { ...DEFAULT_CONFIG };
    this.selectedId = null;
    this.models = new ModelView(this);
    this.board = new BoardView(this);
    this.camera = new CameraController(this);
    this.environment = null;
    this.input = new PointerControls(this);
    this.lastFrame = performance.now();
    this.engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = clamp((now - this.lastFrame) / 1000, 0, 0.055);
      this.lastFrame = now;
      if (this.config.perspective === 'package') { this.callbacks.onTableFrame?.(); return; }
      this.tickCamera(dt);
      this.models.tickMotion(dt);
      this.scene.render();
      this.callbacks.onTableFrame?.();
      this.callbacks.onSelectionProjection?.(this.selectionProjection());
      if (this.callbacks.onLabelsProjection) this.callbacks.onLabelsProjection(this.labelsProjection());
    });
    this.resizeHandler = () => { this.engine.resize(); if (this.is2d) this.camera.updateFlatBounds(); };
    window.addEventListener('resize', this.resizeHandler);
    this.blurHandler = () => { this.clearMovement(true); this.camera.releaseLook(); };
    window.addEventListener('blur', this.blurHandler);
    this.lockHandler = () => {
      this.camera.pointerLocked = document.pointerLockElement === this.canvas;
      this.callbacks.onCameraState?.(this.cameraInfo());
    };
    document.addEventListener('pointerlockchange', this.lockHandler);
  }

  get entries() { return this.models.entries; }
  get is2d() { return this.config.perspective === '2d'; }
  get isGame() { return this.config.perspective === 'game'; }
  get pointerLocked() { return this.camera.pointerLocked; }
  get cameraMode() { return this.camera.cameraMode; }

  transformItem(id, patch) {
    this.models.confirmMotion(id);
    const entry = this.entries.get(id);
    if (!entry) return null;
    const record = this.callbacks.onTransform
      ? this.callbacks.onTransform(id, structuredClone(patch))
      : { ...entry.record, ...patch };
    if (record) this.updateItem(record);
    return record;
  }

  cameraInfo(...args) { return this.camera.cameraInfo(...args); }
  setObserverFlightMode(...args) { return this.camera.setObserverFlightMode(...args); }
  setCameraMode(...args) { return this.camera.setCameraMode(...args); }
  attachToSelected(...args) { return this.camera.attachToSelected(...args); }
  returnToTable(...args) { return this.camera.returnToTable(...args); }
  requestMouseLock(...args) { return this.camera.requestMouseLock(...args); }
  setInputBlocked(...args) { return this.camera.setInputBlocked(...args); }
  handleKey(...args) { return this.config.perspective !== 'package' && this.camera.handleKey(...args); }
  clearMovement(...args) { return this.camera.clearMovement(...args); }
  tickCamera(...args) { return this.camera.tickCamera(...args); }
  fitCamera(...args) { return this.camera.fitCamera(...args); }
  async configure(config, resetView = false, restoreItems = true) {
    if (this.isGame && (resetView || config.perspective !== 'game')) this.camera.returnToTable();
    const changed = this.is2d !== (config.perspective === '2d');
    const records = changed && restoreItems ? [...this.entries.values()].map(entry => structuredClone(entry.record)) : [];
    if (changed) this.clearItems();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.camera.applyPerspective();
    if (!this.is2d && !this.environment) this.environment = new SpaceEnvironment(this.scene);
    this.environment?.mesh.setEnabled(!this.is2d);
    if (this.is2d) this.models.pruneTemplates();
    this.scene.imageProcessingConfiguration.contrast = this.is2d ? 1 : 1.12;
    this.scene.imageProcessingConfiguration.exposure = this.is2d ? 1 : 1.06;
    this.canvas.setAttribute?.('aria-label', this.is2d ? 'Игровое 2D поле' : this.isGame ? 'Игровая сцена' : 'Игровое 3D поле');
    const app = document.getElementById?.('app'); if (app) app.dataset.perspective = this.config.perspective;
    await this.board.configure(this.config, resetView || changed);
    for (const entry of this.entries.values()) if (entry.isMapTile) this.updateItem(entry.record);
    await Promise.all(records.map(record => this.addItem(record)));
    if (this.isGame && config.cinematic && (resetView || changed)) this.camera.setCameraMode('cinematic');
    this.callbacks.onCameraState?.(this.cameraInfo());
  }
  setFloorTexture(...args) { return this.board.setFloorTexture(...args); }
  setGridVisible(...args) { return this.board.setGridVisible(...args); }
  setGridSettings(...args) { return this.board.setGridSettings(...args); }
  setMap(...args) { return this.board.setMap(...args); }
  getContainer(...args) { return this.models.getContainer(...args); }
  addItem(...args) { return this.models.addItem(...args); }
  updateItem(...args) { return this.models.updateItem(...args); }
  removeItem(...args) { return this.models.removeItem(...args); }
  clearItems(...args) { return this.models.clearItems(...args); }
  animationNames(...args) { return this.models.animationNames(...args); }
  playAnimation(...args) { return this.models.playAnimation(...args); }
  rotateFigure(...args) { return this.models.rotateFigure(...args); }
  pointFromClient(...args) { return this.input.pointFromClient(...args); }
  setInteractionMode(...args) { return this.input.setInteractionMode(...args); }
  endRotate(...args) { return this.input.endRotate(...args); }
  endDrag(...args) { return this.input.endDrag(...args); }

  select(id) {
    this.selectedId = id;
    for (const [key, entry] of this.entries) {
      if (entry.ring) entry.ring.isVisible = key === id && !entry.isMapTile;
      if (entry.tileBorder) entry.tileBorder.isVisible = key === id;
    }
    this.callbacks.onSelect?.(id);
  }

  selectionProjection(id = this.selectedId) {
    const entry = this.entries.get(id);
    if (!entry || entry.record.visible === false && this.callbacks.role !== 'gm' || !entry.root.isEnabled()) return null;
    const camera = this.scene.activeCamera;
    if (!camera) return null;
    const scale = Math.max(0.1, entry.record.scale || 1);
    const pos = entry.root.position;
    const bounds = entry.isMapTile ? tileBounds(entry.record) : null;
    const dimensions = bounds ? { width: (bounds.maxX - bounds.minX) / 2, depth: (bounds.maxZ - bounds.minZ) / 2, height: .05 }
      : entry.isToken ? { width: .52 * scale, height: .08 * scale } : { width: Math.max(.85, (entry.bodySize?.width || 0) / 2, (entry.bodySize?.depth || 0) / 2, entry.baseBounds?.radius || 0) * scale, height: (Math.max(1.6, entry.bodySize?.height || 0) + entry.miniature.position.y) * scale };
    const viewport = camera.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight());
    const matrix = this.scene.getTransformMatrix();
    const ratioX = this.canvas.clientWidth / this.engine.getRenderWidth();
    const ratioY = this.canvas.clientHeight / this.engine.getRenderHeight();
    const points = [];
    for (const dx of [-dimensions.width, dimensions.width]) {
      for (const dz of [-(dimensions.depth ?? dimensions.width), dimensions.depth ?? dimensions.width]) {
        for (const dy of [0, dimensions.height]) {
          const pt = B.Vector3.Project(new B.Vector3(pos.x + dx, pos.y + dy, pos.z + dz), B.Matrix.Identity(), matrix, viewport);
          if (!Number.isFinite(pt.x + pt.y + pt.z) || pt.z <= 0 || pt.z >= 1) return null;
          points.push({ x: pt.x * ratioX, y: pt.y * ratioY });
        }
      }
    }
    return {
      minX: Math.min(...points.map(pt => pt.x)), maxX: Math.max(...points.map(pt => pt.x)),
      minY: Math.min(...points.map(pt => pt.y)), maxY: Math.max(...points.map(pt => pt.y))
    };
  }

  labelsProjection() {
    const result = [];
    for (const [id, entry] of this.entries) if (entry.record.label) {
      const bounds = this.selectionProjection(id);
      if (bounds) result.push({ id, text: entry.record.label, x: (bounds.minX+bounds.maxX)/2, y: bounds.maxY+10, ghost: entry.record.visible===false });
    }
    return result;
  }
  dispose() {
    this.engine.stopRenderLoop();
    this.input.dispose();
    this.models.dispose();
    this.board.dispose();
    this.environment?.dispose();
    window.removeEventListener('resize', this.resizeHandler);
    window.removeEventListener('blur', this.blurHandler);
    document.removeEventListener('pointerlockchange', this.lockHandler);
    this.scene.dispose();
    this.engine.dispose();
  }
}
