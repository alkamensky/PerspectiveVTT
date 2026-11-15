import { getAsset } from '../storage.js';
import { wrapDegrees } from '../cameraMath.js';
import { babylon as B, color } from './engine.js';
import { BaseView } from './bases.js';
import { modelFit, normalizeModelSize } from '../core/modelSize.js';
import { buildToken, updateToken } from './tokens.js';
import { buildMapTile, updateMapTile } from './mapTiles.js';
import { characterVisual } from '../core/characters.js';
import { applyPresentation } from './presentation.js';

export class ModelView {
  constructor(host) {
    this.host = host;
    this.entries = new Map();
    this.modelTemplates = new Map();
    this.containerLoads = new Map();
    this.templateGeneration = 0;
    this.bases = new BaseView(host);
  }

  async getContainer(assetId) {
    if (this.modelTemplates.has(assetId)) return this.modelTemplates.get(assetId);
    if (this.containerLoads.has(assetId)) return this.containerLoads.get(assetId);
    const generation = this.templateGeneration;
    const loading = (async () => {
      const record = await getAsset(assetId);
      if (!record) throw new Error('Не найден файл модели в IndexedDB.');
      const file = new File([record.blob], record.name || 'model.glb', { type: 'model/gltf-binary' });
      const container = await B.SceneLoader.LoadAssetContainerAsync('file:', file, this.host.scene, undefined, '.glb');
      container.removeAllFromScene();
      if (generation !== this.templateGeneration) { container.dispose(); throw new DOMException('Сцена уже сменилась.', 'AbortError'); }
      this.modelTemplates.set(assetId, container);
      return container;
    })();
    this.containerLoads.set(assetId, loading);
    try { return await loading; }
    finally { if (this.containerLoads.get(assetId) === loading) this.containerLoads.delete(assetId); }
  }

  clearTemplates() {
    this.templateGeneration++;
    this.containerLoads.clear();
    for (const container of this.modelTemplates.values()) container.dispose();
    this.modelTemplates.clear();
  }

  modelBounds(roots) {
    const min = new B.Vector3(Infinity, Infinity, Infinity);
    const max = new B.Vector3(-Infinity, -Infinity, -Infinity);
    let found = 0;
    for (const root of roots) {
      const meshes = root.getChildMeshes ? root.getChildMeshes(false) : [];
      if (root instanceof B.AbstractMesh) meshes.unshift(root);
      for (const mesh of meshes) {
        if (mesh.getTotalVertices?.() <= 0) continue;
        mesh.computeWorldMatrix(true);
        const bbox = mesh.getBoundingInfo().boundingBox;
        min.minimizeInPlace(bbox.minimumWorld);
        max.maximizeInPlace(bbox.maximumWorld);
        found++;
      }
    }
    return found ? { min, max } : null;
  }

  async addItem(record) {
    record = structuredClone(record);
    if (this.entries.has(record.id)) this.removeItem(record.id);
    const root = new B.TransformNode(`figure:${record.id}`, this.host.scene);
    const miniature = new B.TransformNode(`miniature:${record.id}`, this.host.scene); miniature.parent = root;
    const visual = new B.TransformNode(`visual:${record.id}`, this.host.scene); visual.parent = miniature;
    const renderRecord = characterVisual(record, this.host.is2d);
    const entry = { root, miniature, visual, record, renderRecord, animations: [], instance: null, ring: null };
    this.entries.set(record.id, entry);
    try {
      if (record.kind === 'map-tile') {
        entry.isMapTile = true;
        if (this.host.is2d) await buildMapTile(entry, this.host, () => this.entries.get(record.id) === entry);
        if (this.entries.get(record.id) !== entry) return;
      } else if (this.host.is2d || renderRecord.kind === 'token') {
        await buildToken(entry, this.host, () => this.entries.get(record.id) === entry);
        if (this.entries.get(record.id) !== entry) return;
      } else if (renderRecord.kind === 'glb') {
        const container = await this.getContainer(renderRecord.assetId);
        // Removal/replacement can happen while the file is still loading.
        // The obsolete request must not resurrect meshes outside entries.
        if (this.entries.get(record.id) !== entry) return;
        const instance = container.instantiateModelsToScene(name => `${record.id}:${name}`, false, { doNotInstantiate: true });
        entry.instance = instance;
        for (const node of instance.rootNodes) node.parent = visual;
        const bounds = this.modelBounds(instance.rootNodes);
        entry.nativeBounds = bounds;
        entry.animations = instance.animationGroups || [];
        for (const group of entry.animations) group.stop();
        for (const node of instance.rootNodes) {
          const nodes = [node, ...(node.getDescendants?.(false) || [])];
          for (const n of nodes) {
            if (n instanceof B.AbstractMesh) n.metadata = { ...n.metadata, figureId: record.id };
          }
        }
      } else {
        this.buildStarterFigure(entry, record.kind === 'robot');
        entry.nativeBounds = this.modelBounds([visual]);
      }
      if (!entry.isMapTile) this.addRing(entry);
      // Network updates may have arrived while this model was loading.
      this.updateItem(entry.record);
    } catch (error) {
      if (this.entries.get(record.id) === entry) this.removeItem(record.id);
      throw error;
    }
  }

  buildStarterFigure(entry, robot) {
    const { visual: root, record } = entry;
    const metal = new B.StandardMaterial(`metal-${record.id}`, this.host.scene);
    metal.diffuseColor = color(robot ? '#8098b1' : '#d5a879');
    metal.specularColor = color('#758ba3');
    const accent = new B.StandardMaterial(`accent-${record.id}`, this.host.scene);
    accent.diffuseColor = color(robot ? '#dd865b' : '#446e89');
    const body = B.MeshBuilder.CreateBox(`body-${record.id}`, { width: robot ? 0.55 : 0.40, height: robot ? 0.69 : 0.56, depth: 0.32 }, this.host.scene);
    body.position.y = robot ? 0.95 : 0.87;
    body.parent = root;
    body.material = metal;
    const head = B.MeshBuilder.CreateSphere(`head-${record.id}`, { diameter: robot ? 0.34 : 0.28, segments: 12 }, this.host.scene);
    head.position.y = robot ? 1.45 : 1.34;
    head.parent = root;
    head.material = accent;
    for (const direction of [-1, 1]) {
      const leg = B.MeshBuilder.CreateCylinder(`leg-${record.id}`, { height: 0.52, diameter: 0.15 }, this.host.scene);
      leg.position.set(direction * 0.16, 0.31, 0);
      leg.parent = root;
      leg.material = metal;
      const arm = B.MeshBuilder.CreateBox(`arm-${record.id}`, { width: 0.14, height: 0.55, depth: 0.18 }, this.host.scene);
      arm.position.set(direction * (robot ? 0.39 : 0.3), 0.91, 0);
      arm.parent = root;
      arm.material = accent;
    }
    for (const mesh of root.getChildMeshes()) mesh.metadata = { figureId: record.id };
  }

  addRing(entry) {
    const ring = B.MeshBuilder.CreateTorus(`ring-${entry.record.id}`, { diameter: 1.05, thickness: 0.026, tessellation: 48 }, this.host.scene);
    ring.parent = entry.root;
    ring.position.y = 0.06;
    ring.isPickable = false;
    ring.renderingGroupId = this.host.is2d ? 1 : 0;
    const material = new B.StandardMaterial(`ring-mat-${entry.record.id}`, this.host.scene);
    material.emissiveColor = color('#f6c56b');
    material.disableLighting = true;
    ring.material = material;
    ring.isVisible = this.host.selectedId === entry.record.id;
    entry.ring = ring;
  }

  updateItem(record) {
    const entry = this.entries.get(record.id);
    if (!entry) return;
    if (entry.isMapTile) { updateMapTile(entry, record, this.host); applyPresentation(entry,record,this.host); return; }
    if (entry.isToken) { updateToken(entry, record, this.host); applyPresentation(entry,record,this.host); return; }
    entry.record = structuredClone(record);
    const size = normalizeModelSize(record.modelSize);
    const sizeKey = JSON.stringify(size);
    if (entry.nativeBounds && entry.sizeKey !== sizeKey) {
      const bounds = entry.nativeBounds;
      const fit = entry.renderRecord.kind === 'glb' || size ? modelFit(bounds, size) : 1;
      entry.visual.scaling.setAll(fit);
      if (entry.renderRecord.kind === 'glb' || size) entry.visual.position.set(-(bounds.min.x + bounds.max.x) / 2 * fit, -bounds.min.y * fit, -(bounds.min.z + bounds.max.z) / 2 * fit);
      else entry.visual.position.set(0, 0, 0);
      entry.bodySize = { width: (bounds.max.x - bounds.min.x) * fit, height: (bounds.max.y - bounds.min.y) * fit, depth: (bounds.max.z - bounds.min.z) * fit };
      entry.sizeKey = sizeKey;
    }
    this.bases.sync(entry);
    const height = entry.miniature.position.y;
    if (entry.ring) {
      entry.ring.position.y = height + .035;
      const diameter = entry.baseBounds ? entry.baseBounds.radius * 2 + .12 : 1.05;
      entry.ring.scaling.set(diameter / 1.05, 1, diameter / 1.05);
    }
    const { x = 0, y = 0, z = 0 } = record.position || {};
    entry.root.position.set(x, y + (record.elevation || 0), z);
    entry.root.rotation.y = ((record.rotation || 0) * Math.PI) / 180;
    entry.root.scaling.setAll(record.scale || 1);
    applyPresentation(entry,record,this.host);
    if (this.host.camera.cameraMode === 'follow' && this.host.camera.followTargetId === record.id) {
      this.host.camera.followYaw = entry.root.rotation.y;
      this.host.camera.updateFollowCamera();
    }
  }

  removeItem(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (this.host.camera.followTargetId === id) this.host.camera.setCameraMode('free');
    if (this.host.selectedId === id) this.host.selectedId = null;
    this.bases.disposeEntry(entry);
    if (entry.tokenURL) URL.revokeObjectURL(entry.tokenURL);
    if (entry.tileGrid) { entry.tileGrid.material = null; entry.tileGrid.dispose(); }
    entry.tokenMaterial?.dispose(false, true);
    entry.instance?.dispose();
    entry.root.getChildMeshes().forEach(mesh => { if (mesh.material?.name?.startsWith('metal-') || mesh.material?.name?.startsWith('accent-') || mesh.material?.name?.startsWith('ring-mat-')) mesh.material.dispose(); });
    entry.root.dispose(false, true);
    this.entries.delete(id);
  }

  clearItems() {
    for (const id of [...this.entries.keys()]) this.removeItem(id);
    this.host.select(null);
  }

  animationNames(id) {
    const entry = this.entries.get(id);
    if (!entry) return [];
    if (entry.isToken || entry.isMapTile) return [];
    if (entry.renderRecord.kind !== 'glb') return ['Вращение (демо)'];
    return entry.animations.map(group => group.name);
  }

  playAnimation(id, name) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.isToken || entry.isMapTile) return false;
    if (entry.renderRecord.kind !== 'glb') {
      const from = entry.root.rotation.y;
      B.Animation.CreateAndStartAnimation(`spin-${id}`, entry.root, 'rotation.y', 45, 45, from, from + 2 * Math.PI, B.Animation.ANIMATIONLOOPMODE_CONSTANT);
      return true;
    }
    const group = entry.animations.find(anim => anim.name === name);
    if (!group) return false;
    for (const anim of entry.animations) anim.stop();
    group.start(false);
    return true;
  }

  rotateFigure(id, degrees) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.host.transformItem(id, { rotation: wrapDegrees((entry.record.rotation || 0) + degrees) });
    if (this.host.camera.cameraMode === 'follow' && this.host.camera.followTargetId === id) {
      this.host.camera.followYaw = entry.root.rotation.y;
      this.host.camera.updateFollowCamera();
    }
    return true;
  }

  dispose() {
    this.clearItems();
    this.clearTemplates();
    this.bases.dispose();
  }
}
