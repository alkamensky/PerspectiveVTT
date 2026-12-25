import { getAsset } from '../storage.js';
import { ModelView } from '../view/models.js';

// Shared, bounded thumbnail cache. Only one small offscreen renderer works at a time.
const cache = new Map();
let queue = Promise.resolve();

export async function renderModel(item) {
  const B = window.BABYLON;
  const canvas = document.createElement('canvas');
  if (!canvas.toDataURL) return null; // Minimal DOM / NullEngine tests.
  canvas.width = item.portrait ? 512 : 240; canvas.height = item.portrait ? 512 : 180;
  const engine = new B.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, audioEngine: false });
  const scene = new B.Scene(engine);
  let models;
  try {
    scene.clearColor = new B.Color4(.10, .13, .18, 1);
    const camera = new B.ArcRotateCamera('thumbnail', -Math.PI / 3, Math.PI / 3, 5, B.Vector3.Zero(), scene);
    camera.minZ = .001;
    new B.HemisphericLight('thumbnail-light', new B.Vector3(0, 1, .5), scene).intensity = 1.5;
    const host = { scene, selectedId: null, select() {}, camera: { cameraMode: 'free' } };
    models = new ModelView(host);
    if (item.figures) {
      const ground = B.MeshBuilder.CreateGround('board', { width: item.config.cols, height: item.config.rows }, scene);
      const material = new B.StandardMaterial('board', scene);
      material.diffuseColor = B.Color3.FromHexString('#496076'); ground.material = material;
      for (const figure of item.figures.filter(figure => figure.visible !== false).slice(0, 30)) await models.addItem(figure).catch(() => {});
    } else if (item.builtin) {
      await models.addItem({ id: 'preview', kind: item.builtin === 'robot' ? 'robot' : 'stock', position: { x: 0, y: 0, z: 0 } });
    } else {
      await models.addItem({ id: 'thumbnail', kind: 'glb', assetId: item.id, position: { x: 0, y: 0, z: 0 }, base: item.base, modelSize: item.modelSize });
    }
    const min = new B.Vector3(Infinity, Infinity, Infinity), max = new B.Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of scene.meshes) {
      if (!mesh.isEnabled() || !mesh.isVisible || !mesh.getTotalVertices()) continue;
      mesh.computeWorldMatrix(true);
      const bounds = mesh.getBoundingInfo().boundingBox;
      min.minimizeInPlace(bounds.minimumWorld); max.maximizeInPlace(bounds.maximumWorld);
    }
    if (!Number.isFinite(min.x)) return null;
    camera.setTarget(min.add(max).scale(.5));
    const radius = Math.max(max.subtract(min).length() * .5, .01);
    camera.radius = radius / Math.sin(camera.fov / 2) * 1.15;
    camera.maxZ = Math.max(100, camera.radius * 10);
    await scene.whenReadyAsync();
    scene.render();
    return canvas.toDataURL('image/webp', .8);
  } finally { models?.dispose(); scene.dispose(); engine.dispose(); canvas.width = canvas.height = 0; }
}

async function createPreview(item) {
  const imageId = item.figures ? item.config.imageId : item.kind === 'image' || item.mediaType === 'image' ? item.id : null;
  if (imageId) {
    const record = await getAsset(imageId);
    if (record) {
      const url = URL.createObjectURL(record.blob);
      try {
        const image = new Image(); image.src = url; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 180;
        const context = canvas.getContext('2d');
        const scale = Math.max(240 / image.width, 180 / image.height);
        context.drawImage(image, (240 - image.width * scale) / 2, (180 - image.height * scale) / 2, image.width * scale, image.height * scale);
        return canvas.toDataURL('image/webp', .8);
      } finally { URL.revokeObjectURL(url); }
    }
  }
  if (item.figures && item.config.perspective === '2d') return null;
  if (item.figures && item.config.mapId) return renderModel({ id: item.config.mapId });
  return renderModel(item);
}

export function attachPreview(target, item, isCurrent = () => true, retried = false) {
  if (item.config?.perspective === 'package') return;
  const key = item.figures ? JSON.stringify(item) : JSON.stringify([item.id || item.builtin, item.base || null, item.modelSize || null]);
  if (!cache.has(key)) {
    const pending = queue.then(() => isCurrent() ? createPreview(item) : null).catch(() => null);
    queue = pending.then(() => {});
    cache.set(key, pending);
    pending.then(result => { if (!result && cache.get(key) === pending) cache.delete(key); });
    if (cache.size > 80) cache.delete(cache.keys().next().value);
  }
  cache.get(key).then(url => {
    if (!url && isCurrent() && !retried && !cache.has(key)) { attachPreview(target, item, isCurrent, true); return; }
    if (!url || !isCurrent()) return;
    const image = document.createElement('img'); image.src = url; image.alt = ''; image.draggable = false;
    image.className = 'content-preview'; target.appendChild(image); target.classList.add('has-preview');
  });
}
