import { babylon as B } from './engine.js';

// Host-owned, non-pickable annotations. Extensions never receive Babylon objects.
export class ExtensionOverlays {
  constructor(view) { this.view = view; this.groups = new Map(); }
  clear(id) {
    for (const { mesh, material } of this.groups.get(id) || []) { mesh.dispose(); material?.dispose(); }
    this.groups.delete(id);
  }
  set(id, items) {
    const created = [];
    try {
      for (const item of items) {
        const name = `extension:${id}:${item.id}`;
        const mesh = item.shape === 'ring'
          ? B.MeshBuilder.CreateTorus(name, { diameter: item.radius * 2, thickness: .045, tessellation: 48 }, this.view.scene)
          : B.MeshBuilder.CreateSphere(name, { diameter: item.radius * 2, segments: 12 }, this.view.scene);
        const material = new B.StandardMaterial(`${name}:material`, this.view.scene);
        created.push({ mesh, material });
        material.disableLighting = true; material.emissiveColor = B.Color3.FromHexString(item.color); material.alpha = item.opacity;
        mesh.material = material; mesh.isPickable = false;
        if (item.figureId) mesh.parent = this.view.entries.get(item.figureId)?.root || null;
        mesh.position.set(item.position.x, item.position.y, item.position.z);
      }
    } catch (error) { for (const { mesh, material } of created) { mesh.dispose(); material.dispose(); } throw error; }
    this.clear(id); this.groups.set(id, created); return true;
  }
  dispose() { for (const id of [...this.groups.keys()]) this.clear(id); }
}
