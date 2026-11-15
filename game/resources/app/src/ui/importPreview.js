import { $ } from './dom.js';
import { ModelView } from '../view/models.js';
import { prepareModel, isModelFile } from '../importers/models.js';
import { normalizeModelSize } from '../core/modelSize.js';

// A staging-only scene: source bytes are decoded without importing them to storage.
export function createImportPreview() {
  let session = null, frame = null, version = 0;
  function dispose() {
    version++; const old = session; session = null;
    if (!old) return;
    old.closed = true; old.engine.stopRenderLoop();
    old.loading.finally(() => { old.models.dispose(); old.scene.dispose(); old.engine.dispose(); });
  }
  function update(size, base) {
    if (!session) return;
    session.settings = { modelSize: normalizeModelSize(size), base };
    if (!session.loaded) return;
    session.models.updateItem({ ...session.figure, ...session.settings });
    const entry = session.models.entries.get(session.figure.id);
    if (entry?.bodySize) {
      const { width, height, depth } = entry.bodySize;
      const extent = Math.max(width, height, depth);
      if (extent > session.camera.radius) {
        session.camera.upperRadiusLimit = Math.max(250, extent * 5);
        session.camera.radius = extent * 1.6;
        session.camera.maxZ = Math.max(1000, extent * 10);
        session.camera.target.y = height / 2;
      }
      $('import-preview-dimensions').textContent = `${width.toFixed(2)} × ${height.toFixed(2)} × ${depth.toFixed(2)} клеток · ширина × высота × глубина`;
    }
  }
  async function show(file, companions, size, base) {
    if (!file || !isModelFile(file)) { dispose(); $('model-import-preview').hidden = true; return; }
    if (session?.file === file && session.companions.length === companions.length && session.companions.every((item, index) => item === companions[index])) { update(size, base); return; }
    dispose(); const token = version;
    $('model-import-preview').hidden = false; $('import-preview-dimensions').textContent = 'Подготовка 3D-модели…';
    // Allow the previous scene to finish disposing before reusing its canvas.
    if (frame) await frame;
    const prepared = await prepareModel(file, companions);
    if (token !== version) return;
    const B = window.BABYLON, canvas = $('import-preview-canvas');
    const engine = new B.Engine(canvas, true, { preserveDrawingBuffer: true, audioEngine: false });
    const scene = new B.Scene(engine); scene.clearColor = new B.Color4(.065, .075, .11, 1);
    const camera = new B.ArcRotateCamera('import-camera', -Math.PI / 3, 1.08, 8, new B.Vector3(0, 1, 0), scene);
    camera.minZ = .01; camera.lowerRadiusLimit = .4; camera.upperRadiusLimit = 250; camera.attachControl(canvas, true);
    new B.HemisphericLight('import-light', new B.Vector3(.3, 1, -.3), scene).intensity = 1.4;
    const grid = [];
    for (let i = -5; i <= 5; i++) { grid.push([new B.Vector3(i, 0, -5), new B.Vector3(i, 0, 5)]); grid.push([new B.Vector3(-5, 0, i), new B.Vector3(5, 0, i)]); }
    const lines = B.MeshBuilder.CreateLineSystem('import-grid', { lines: grid }, scene); lines.color = new B.Color3(.28, .35, .45); lines.isPickable = false;
    const reference = B.MeshBuilder.CreateLines('one-cell-reference', { points: [new B.Vector3(-2, 0, 0), new B.Vector3(-2, 1, 0), new B.Vector3(-1, 1, 0), new B.Vector3(-1, 0, 0)] }, scene);
    reference.color = new B.Color3(1, .72, .4);
    const models = new ModelView({ scene, selectedId: null, select() {}, camera: { cameraMode: 'free' } });
    const figure = { id: 'import-miniature', kind: 'glb', assetId: 'staged-model', position: { x: 0, y: 0, z: 0 }, scale: 1, modelSize: normalizeModelSize(size), base };
    const current = { file, companions: [...companions], engine, scene, camera, models, figure, loaded: false, closed: false, settings: { modelSize: normalizeModelSize(size), base } };
    session = current;
    current.loading = (async () => {
      const container = await B.SceneLoader.LoadAssetContainerAsync('file:', prepared.file, scene, undefined, '.glb');
      container.removeAllFromScene(); models.modelTemplates.set('staged-model', container);
      if (!current.closed) await models.addItem(figure);
    })().catch(error => { if (!current.closed) $('import-preview-dimensions').textContent = 'Ошибка предпросмотра: ' + error.message; });
    frame = current.loading;
    await current.loading;
    if (current.closed || session !== current) return;
    await scene.whenReadyAsync();
    if (current.closed || session !== current) return;
    current.loaded = true; update(current.settings.modelSize, current.settings.base);
    engine.resize(); scene.render(); engine.runRenderLoop(() => { if ($('base-editor-backdrop').hidden) scene.render(); });
  }
  window.addEventListener('resize', () => session?.engine.resize());
  return { show: (...args) => show(...args).catch(error => { $('import-preview-dimensions').textContent = 'Ошибка предпросмотра: ' + error.message; }), update, dispose };
}
