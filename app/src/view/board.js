import { gridMetrics, makeGridLines } from '../grids.js';
import { getAsset } from '../storage.js';
import { babylon as B, color, safeSpan } from './engine.js';
import { flatGridMaterial, makeFlatGrid, updateFlatGrid } from './flatGrid.js';

export class BoardView {
  constructor(host) {
    this.host = host;
    this.ground = null;
    this.board = null;
    this.gridLines = null;
    this.mapEntry = null;
    this.texture = null;
    this.textureUrl = null;
    this.textureRequest = 0;
    this.mapRequest = 0;
  }

  async configure(config, resetView = false) {
    this.host.config = { ...this.host.config, ...config };
    this.disposeBase();
    const m = gridMetrics(this.host.config);
    const board = B.MeshBuilder.CreateBox('base_plate', { width: m.width + 0.24, depth: m.depth + 0.24, height: 0.17 }, this.host.scene);
    board.position.y = -0.115;
    board.isPickable = false;
    const boardMat = new B.StandardMaterial('board_mat', this.host.scene);
    boardMat.diffuseColor = color('#222f43');
    boardMat.specularColor = color('#0a121a');
    board.material = boardMat;
    board.isVisible = !this.host.is2d;
    this.board = board;

    this.ground = B.MeshBuilder.CreateGround('floor', { width: m.width, height: m.depth }, this.host.scene);
    this.ground.metadata = { surface: true };
    const material = new B.StandardMaterial('floor_mat', this.host.scene);
    material.diffuseColor = color('#c9d0d4');
    material.specularColor = color('#17191e');
    material.disableLighting = !!this.host.is2d;
    material.emissiveColor = this.host.is2d ? color('#c9d0d4') : B.Color3.Black();
    this.ground.material = material;
    const textureLoading = this.setFloorTexture(this.host.config.imageId), textureRequest = this.textureRequest;
    textureLoading.catch(error => {
      if (textureRequest === this.textureRequest) this.host.callbacks.onError?.('Не удалось загрузить изображение карты: ' + error.message);
    });

    if (this.host.is2d) {
      this.gridMaterial = flatGridMaterial(this.host);
      this.gridLines = makeFlatGrid(this.host, m.width, m.depth);
    } else {
      const lines = makeGridLines(this.host.config, B.Vector3);
      this.gridLines = B.MeshBuilder.CreateLineSystem('grid', { lines, updatable: false }, this.host.scene);
      this.gridLines.color = color('#344962'); this.gridLines.alpha = .7;
    }
    this.gridLines.isPickable = false;
    this.gridLines.isVisible = this.host.config.showGrid !== false;

    // Geometry and camera are usable while optional map materials are still arriving.
    void this.setMap(this.host.config.mapId);
    if (resetView) this.host.camera.fitCamera();
  }

  disposeBase() {
    this.textureRequest++;
    this.texture?.dispose();
    if (this.ground) { this.ground.material?.dispose(); this.ground.dispose(); this.ground = null; }
    if (this.board) { this.board.material?.dispose(); this.board.dispose(); this.board = null; }
    if (this.gridLines) { this.gridLines.dispose(); this.gridLines = null; }
    this.gridMaterial?.dispose(); this.gridMaterial = null;
    if (this.textureUrl) { URL.revokeObjectURL(this.textureUrl); this.textureUrl = null; }
    this.texture = null;
  }

  async setFloorTexture(imageId) {
    const request = ++this.textureRequest;
    if (!this.ground) return;
    const material = this.ground.material;
    if (material.diffuseTexture) {
      material.diffuseTexture.dispose();
      material.diffuseTexture = null;
    }
    if (this.textureUrl) { URL.revokeObjectURL(this.textureUrl); this.textureUrl = null; }
    material.diffuseColor = color('#c9d0d4');
    if (this.host.is2d) { material.emissiveTexture = null; material.emissiveColor = color('#c9d0d4'); }
    this.host.config.imageId = imageId || null;
    if (!imageId) return;
    let record;
    try { record = await getAsset(imageId); }
    catch (error) { if (request !== this.textureRequest || error.name === 'AbortError') return; throw error; }
    if (request !== this.textureRequest || this.ground?.material !== material) return;
    if (!record) { this.host.callbacks.onError?.('Изображение карты не найдено в локальном хранилище.'); return; }
    const url = URL.createObjectURL(record.blob);
    this.textureUrl = url;
    const texture = new B.Texture(url, this.host.scene, false, !!this.host.is2d, B.Texture.TRILINEAR_SAMPLINGMODE);
    this.texture = texture;
    texture.wrapU = B.Texture.CLAMP_ADDRESSMODE;
    texture.wrapV = B.Texture.CLAMP_ADDRESSMODE;
    material.diffuseColor = B.Color3.White();
    material.diffuseTexture = texture;
    if (this.host.is2d) { material.emissiveTexture = texture; material.emissiveColor = B.Color3.White(); }
  }

  setGridVisible(visible) {
    this.host.config.showGrid = visible;
    if (this.gridLines) this.gridLines.isVisible = visible;
    for (const entry of this.host.entries.values()) if (entry.tileGrid) entry.tileGrid.isVisible = visible && entry.record.visible !== false;
  }
  setGridSettings(patch) {
    Object.assign(this.host.config, patch);
    updateFlatGrid(this.gridMaterial, this.host.config);
  }

  async setMap(assetId) {
    const request = ++this.mapRequest;
    if (this.mapEntry) {
      this.mapEntry.instance?.dispose();
      this.mapEntry.root.dispose(false, true);
      this.mapEntry = null;
    }
    this.host.config.mapId = assetId || null;
    if (!assetId || this.host.is2d) return;
    try {
      const container = await this.host.models.getContainer(assetId);
      if (request !== this.mapRequest || this.host.is2d) return;
      const instance = container.instantiateModelsToScene(name => `map:${name}`, false, { doNotInstantiate: true });
      const mapRoot = new B.TransformNode('map_root', this.host.scene);
      for (const node of instance.rootNodes) node.parent = mapRoot;
      const bounds = this.host.models.modelBounds(instance.rootNodes);
      if (bounds) {
        const dims = bounds.max.subtract(bounds.min);
        const size = gridMetrics(this.host.config);
        const factor = Math.min((size.width - 0.4) / safeSpan(dims.x, 0.001), (size.depth - 0.4) / safeSpan(dims.z, 0.001));
        mapRoot.scaling.setAll(Math.max(0.0001, Math.min(factor, 1000)));
        mapRoot.position.set(-(bounds.min.x + dims.x / 2) * factor, -bounds.min.y * factor, -(bounds.min.z + dims.z / 2) * factor);
      }
      for (const node of instance.rootNodes) {
        for (const n of [node, ...(node.getDescendants?.(false) || [])]) {
          if (n instanceof B.AbstractMesh) n.metadata = { ...n.metadata, surface: true };
        }
      }
      for (const group of instance.animationGroups) group.stop();
      this.mapEntry = { root: mapRoot, instance };
    } catch (err) {
      if (request !== this.mapRequest || err.name === 'AbortError') return;
      this.host.config.mapId = null;
      this.host.callbacks.onError?.(`Не удалось загрузить 3D-карту: ${err.message}`);
    }
  }

  dispose() {
    this.mapRequest++;
    this.disposeBase();
    if (this.mapEntry) { this.mapEntry.instance?.dispose(); this.mapEntry.root.dispose(); this.mapEntry = null; }
  }
}
