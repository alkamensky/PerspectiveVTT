import { gridMetrics } from '../grids.js';
import { gridParameters } from './gridShader.js';
import { enableSurfaceGrid } from './surfaceGrid.js';
import { getAsset } from '../storage.js';
import { babylon as B, color, safeSpan } from './engine.js';
import { flatGridMaterial, makeFlatGrid, updateFlatGrid } from './flatGrid.js';

export class BoardView {
  constructor(host) {
    this.host = host;
    this.gridSpec = gridParameters(host.config);
    this.ground = null;
    this.board = null;
    this.gridLines = null;
    this.mapEntry = null;
    this.texture = null;
    this.textureUrl = null;
  }

  async configure(config, resetView = false) {
    this.host.config = { ...this.host.config, ...config };
    this.gridSpec = gridParameters(this.host.config);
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
    const floor = this.setFloorTexture(this.host.config.imageId);

    if (this.host.isGame) {
      if (resetView) this.host.camera.fitCamera();
      await this.loadMaterials(floor);
      return;
    }
    if (this.host.is2d) {
      this.gridMaterial = flatGridMaterial(this.host);
      this.gridLines = makeFlatGrid(this.host, m.width, m.depth);
    } else {
      enableSurfaceGrid(this.ground, this.host);
    }

    await this.loadMaterials(floor);
    if (resetView) this.host.camera.fitCamera();
  }

  async loadMaterials(floor) {
    const materials = Promise.all([floor, this.setMap(this.host.config.mapId)]);
    if (this.host.callbacks.role === 'player') materials.catch(e => this.host.callbacks.onError?.(e.message));
    else await materials;
  }

  disposeBase() {
    if (this.ground) { this.texture?.dispose(); this.ground.material?.dispose(); this.ground.dispose(); this.ground = null; }
    if (this.board) { this.board.material?.dispose(); this.board.dispose(); this.board = null; }
    if (this.gridLines) { this.gridLines.dispose(); this.gridLines = null; }
    this.gridMaterial?.dispose(); this.gridMaterial = null;
    if (this.textureUrl) { URL.revokeObjectURL(this.textureUrl); this.textureUrl = null; }
    this.texture = null;
  }

  async setFloorTexture(imageId) {
    if (!this.ground) return;
    const material = this.ground.material;
    if (material.diffuseTexture) {
      material.diffuseTexture.dispose();
      material.diffuseTexture = null;
    }
    if (this.textureUrl) { URL.revokeObjectURL(this.textureUrl); this.textureUrl = null; }
    material.diffuseColor = color(this.host.isGame ? '#233445' : '#c9d0d4');
    if (this.host.is2d) { material.emissiveTexture = null; material.emissiveColor = color('#c9d0d4'); }
    this.host.config.imageId = imageId || null;
    if (!imageId) return;
    const record = await getAsset(imageId);
    if (this.ground?.material !== material || this.host.config.imageId !== imageId) return;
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
    this.gridSpec = gridParameters(this.host.config);
    updateFlatGrid(this.gridMaterial, this.host.config);
  }

  async setMap(assetId) {
    const request = this.mapRequest = {};
    if (this.mapEntry) {
      this.mapEntry.instance?.dispose();
      this.mapEntry.root.dispose(false, true);
      this.mapEntry = null;
    }
    this.host.config.mapId = assetId || null;
    if (!assetId || this.host.is2d) return;
    try {
      const container = await this.host.models.getContainer(assetId);
      if (request !== this.mapRequest) return;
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
          if (n instanceof B.AbstractMesh) {
            n.metadata = { ...n.metadata, surface: true };
            if (!this.host.isGame) enableSurfaceGrid(n, this.host);
          }
        }
      }
      for (const group of instance.animationGroups) group.stop();
      this.mapEntry = { root: mapRoot, instance };
    } catch (err) {
      if (request !== this.mapRequest) return;
      if (this.host.callbacks.role !== 'player') this.host.config.mapId = null;
      this.host.callbacks.onError?.(`Не удалось загрузить 3D-карту: ${err.message}`);
    }
  }

  dispose() {
    this.mapRequest = null;
    this.disposeBase();
    if (this.mapEntry) { this.mapEntry.instance?.dispose(); this.mapEntry.root.dispose(); this.mapEntry = null; }
  }
}
