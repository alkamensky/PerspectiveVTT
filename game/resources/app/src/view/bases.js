import { babylon as B } from './engine.js';
import { normalizeBase, baseGeometry } from '../core/bases.js';
import { getAsset } from '../storage.js';

export class BaseView {
  constructor(host) { this.host = host; this.wood = null; }
  woodTexture() {
    if (this.wood) return this.wood;
    const size = 128, pixels = new Uint8Array(size * size * 3);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const grain = Math.sin(x * .6 + Math.sin(y * .06) * 2 + Math.sin(x * .035 + y * .018) * 5);
      const fine = Math.sin(x * 3.1 + y * .11) * .05;
      const tone = .72 + grain * .16 + fine;
      const index = (y * size + x) * 3;
      pixels[index] = 142 * tone; pixels[index + 1] = 57 * tone; pixels[index + 2] = 35 * tone;
    }
    this.wood = B.RawTexture.CreateRGBTexture(pixels, size, size, this.host.scene, false, false, B.Texture.BILINEAR_SAMPLINGMODE);
    this.wood.name = 'mahogany'; return this.wood;
  }
  disposeEntry(entry) {
    entry.baseTexture?.dispose(); entry.baseTexture = null;
    if (entry.baseUrl) URL.revokeObjectURL(entry.baseUrl);
    entry.baseUrl = null;
    entry.baseMesh?.dispose(); entry.baseMesh = null;
    entry.baseMaterial?.dispose(); entry.baseMaterial = null;
  }
  sync(entry) {
    const base = entry.record.base ? normalizeBase(entry.record.base) : null;
    // Turning the miniature leaves the footprint and its texture intact.
    const { modelRotation, ...surface } = base || {};
    entry.miniature.rotation.y = base?.enabled ? modelRotation * Math.PI / 180 : 0;
    const key = JSON.stringify(surface);
    if (key === entry.baseKey) return;
    this.disposeEntry(entry); entry.baseKey = key; entry.baseBounds = null;
    entry.miniature.position.y = base?.enabled ? base.height : 0;
    if (!base?.enabled) return;
    const geometry = baseGeometry(base);
    const mesh = new B.Mesh(`base:${entry.record.id}`, this.host.scene);
    const data = new B.VertexData();
    data.positions = geometry.positions; data.indices = geometry.indices; data.uvs = geometry.uvs;
    data.normals = []; B.VertexData.ComputeNormals(data.positions, data.indices, data.normals);
    data.applyToMesh(mesh);
    mesh.parent = entry.root; mesh.metadata = { figureId: entry.record.id, miniatureBase: true };
    const material = new B.StandardMaterial(`base-material:${entry.record.id}`, this.host.scene);
    material.diffuseTexture = this.woodTexture(); material.diffuseColor = B.Color3.White();
    material.specularColor = new B.Color3(.22, .13, .08); material.specularPower = 48;
    mesh.material = material;
    entry.baseMesh = mesh; entry.baseMaterial = material; entry.baseBounds = geometry;
    if (base.textureId) this.customTexture(entry, mesh, material, base.textureId);
  }
  async customTexture(entry, mesh, material, id) {
    try {
      const asset = await getAsset(id);
      if (mesh.isDisposed()) return;
      if (!asset) throw new Error('Файл текстуры не найден.');
      const url = URL.createObjectURL(asset.blob); entry.baseUrl = url;
      const release = () => { URL.revokeObjectURL(url); if (entry.baseUrl === url) entry.baseUrl = null; };
      const texture = new B.Texture(url, this.host.scene, false, false, B.Texture.TRILINEAR_SAMPLINGMODE, release, () => { release(); if (!mesh.isDisposed()) { material.diffuseTexture = this.woodTexture(); this.host.callbacks?.onError?.('Не удалось прочитать текстуру подставки.'); } });
      entry.baseTexture = texture; material.diffuseTexture = texture;
    } catch (error) { if (!mesh.isDisposed()) this.host.callbacks?.onError?.('Подставка: ' + error.message); }
  }
  dispose() { this.wood?.dispose(); this.wood = null; }
}
