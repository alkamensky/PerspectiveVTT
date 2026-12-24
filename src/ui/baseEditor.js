import { $ } from './dom.js';
import { normalizeBase, baseCell, baseCentre, connectedBase, baseGeometry } from '../core/bases.js';
import { putAsset } from '../storage.js';
import { ModelView } from '../view/models.js';
import { prepareModel } from '../importers/models.js';

export function createBaseEditor({ state, notify, refreshCameraBlock }) {
  let draft, apply, preview, uploading = false, painting = null;
  function disposePreview() {
    const old = preview; preview = null;
    if (!old) return;
    old.closed = true; old.engine.stopRenderLoop();
    const dispose = () => { old.models.dispose(); old.scene.dispose(); old.engine.dispose(); };
    if (old.loaded) dispose(); else old.loading.finally(dispose);
  }
  function close() {
    if (uploading) return;
    $('base-editor-backdrop').hidden = true; painting = null; disposePreview(); refreshCameraBlock();
  }
  function field() {
    const svg = $('base-grid'); svg.replaceChildren();
    const extent = draft.size * 1.6;
    svg.setAttribute('viewBox', `${-extent / 2} ${-extent / 2} ${extent} ${extent}`);
    const selected = new Set(draft.cells.map(cell => cell.join(',')));
    const half = (draft.size - 1) / 2;
    for (let r = -half; r <= half; r++) for (let q = -half; q <= half; q++) {
      const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      polygon.setAttribute('points', baseCell(draft.grid, q, r).points.map(point => point.join(',')).join(' '));
      polygon.dataset.cell = `${q},${r}`;
      polygon.setAttribute('class', selected.has(`${q},${r}`) && draft.shape === 'custom' ? 'base-cell selected' : 'base-cell');
      polygon.setAttribute('role', 'button'); polygon.setAttribute('tabindex', '0');
      polygon.setAttribute('aria-label', q === 0 && r === 0 ? 'Опорная клетка' : `Клетка ${q}, ${r}`);
      polygon.setAttribute('aria-pressed', String(selected.has(`${q},${r}`)));
      svg.appendChild(polygon);
    }
    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    const centre = baseCentre({ ...draft, cellSize: 1 });
    marker.setAttribute('x', String(centre.x)); marker.setAttribute('y', String(centre.z + .17)); marker.setAttribute('class', 'base-centre-marker'); marker.textContent = '♟'; svg.appendChild(marker);
  }
  function refresh(refit = false) {
    draft = normalizeBase(draft);
    $('base-model-rotation').value = draft.modelRotation;
    $('base-model-angle').value = draft.modelRotation + '°';
    $('base-shape').value = draft.shape; $('base-grid-type').value = draft.grid;
    $('base-grid-size').value = String(draft.size); $('base-diameter').value = draft.diameter;
    $('base-thickness').value = draft.height; $('base-cell-size').value = draft.cellSize;
    $('base-diameter').disabled = draft.shape !== 'circle'; $('base-cell-size').disabled = draft.shape !== 'custom';
    $('base-texture-name').textContent = draft.textureId ? 'Своя текстура' : 'Красное дерево';
    $('base-editor-error').textContent = draft.shape === 'custom' && !connectedBase(draft) ? 'Соедини выбранные клетки с центральной клеткой.' : '';
    field();
    if (preview?.loaded) {
      preview.models.updateItem({ ...preview.figure, base: draft });
      if (refit) {
        const bounds = baseGeometry(draft);
        const body = preview.models.entries.get(preview.figure.id)?.bodySize;
        preview.camera.target.y = (body?.height || 1.5) / 2 + draft.height;
        preview.camera.radius = Math.max(4, bounds.radius * 2.5 + 2, Math.max(body?.height || 0, body?.width || 0, body?.depth || 0) * 1.8);
      }
    }
  }
  async function startPreview(figure) {
    const B = window.BABYLON;
    const engine = new B.Engine($('base-preview-canvas'), true, { preserveDrawingBuffer: true, audioEngine: false });
    const scene = new B.Scene(engine); scene.clearColor = new B.Color4(.055, .075, .11, 1);
    const camera = new B.ArcRotateCamera('base-editor-camera', -Math.PI / 3, 1.1, 4.5, new B.Vector3(0, .7, 0), scene);
    camera.minZ = .01; camera.lowerRadiusLimit = 1; camera.upperRadiusLimit = 40;
    camera.attachControl($('base-preview-canvas'), true);
    new B.HemisphericLight('base-editor-light', new B.Vector3(.3, 1, -.5), scene).intensity = 1.4;
    const host = { scene, selectedId: null, select() {}, callbacks: { onError: message => notify(message, true) }, camera: { cameraMode: 'free' } };
    const models = new ModelView(host);
    const record = { ...figure, id: 'base-editor-miniature', position: { x: 0, y: 0, z: 0 }, scale: 1, rotation: 0, elevation: 0, visible: true, base: draft };
    const session = { engine, scene, camera, models, figure: record, loaded: false, closed: false };
    preview = session;
    session.loading = (async () => {
      if (figure?.sourceFile) {
        const prepared = await prepareModel(figure.sourceFile, figure.companions || []);
        if (session.closed) return;
        const container = await B.SceneLoader.LoadAssetContainerAsync('file:', prepared.file, scene, undefined, '.glb');
        container.removeAllFromScene(); models.modelTemplates.set('base-editor-source', container);
        record.assetId = 'base-editor-source';
      }
      if (!session.closed) await models.addItem(record);
    })().catch(error => { if (!session.closed) notify('Предпросмотр: ' + error.message, true); });
    await session.loading;
    session.loaded = true;
    if (session.closed) return;
    refresh(true); engine.resize(); engine.runRenderLoop(() => scene.render());
  }
  function open(value, onApply, figure = null) {
    disposePreview(); draft = normalizeBase(value); draft.enabled = true; apply = onApply;
    $('base-editor-backdrop').hidden = false; refresh(); refreshCameraBlock();
    startPreview(figure || { kind: 'stock', name: 'Миниатюра' }).catch(error => notify('Не удалось открыть предпросмотр: ' + error.message, true));
  }
  function paint(key, enabled) {
    if (key === '0,0' && !enabled) return;
    if (draft.shape === 'custom' && draft.cells.some(cell => cell.join(',') === key) === enabled) return;
    const cells = new Map(draft.cells.map(cell => [cell.join(','), cell]));
    if (enabled) cells.set(key, key.split(',').map(Number)); else cells.delete(key);
    draft.cells = [...cells.values()]; draft.shape = 'custom'; refresh();
  }
  function install() {
    $('base-editor-cancel').onclick = $('base-editor-close').onclick = close;
    $('base-editor-backdrop').addEventListener('click', event => { if (event.target === $('base-editor-backdrop')) close(); });
    $('base-editor-apply').onclick = () => {
      if (uploading) return;
      if (draft.shape === 'custom' && !connectedBase(draft)) { $('base-editor-error').textContent = 'Подставка должна быть одной связной фигурой.'; return; }
      apply(normalizeBase(draft)); close();
    };
    for (const [id, key] of [['base-shape', 'shape'], ['base-grid-type', 'grid'], ['base-grid-size', 'size'], ['base-diameter', 'diameter'], ['base-thickness', 'height'], ['base-cell-size', 'cellSize']]) {
      $(id).onchange = event => { draft[key] = ['shape', 'grid'].includes(key) ? event.target.value : Number(event.target.value); refresh(true); };
    }
    const rotation = $('base-model-rotation');
    rotation.oninput = () => {
      draft.modelRotation = rotation.valueAsNumber;
      $('base-model-angle').value = draft.modelRotation + '°';
      if (preview?.loaded) preview.models.updateItem({ ...preview.figure, base: draft });
    };
    $('base-reset-rotation').onclick = () => { rotation.value = 0; rotation.oninput(); };
    $('base-reset-shape').onclick = () => { draft.cells = [[0, 0]]; refresh(true); };
    $('base-upload-texture').onclick = () => $('base-texture-input').click();
    $('base-clear-texture').onclick = () => { draft.textureId = null; refresh(); };
    $('base-texture-input').onchange = async event => {
      const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) { notify('Для текстуры выбери PNG, JPG или WebP.', true); return; }
      uploading = true; $('base-editor-apply').disabled = true; $('base-texture-name').textContent = 'Загрузка…';
      try { draft.textureId = (await putAsset(file, 'texture')).id; refresh(); }
      catch (error) { notify('Не удалось сохранить текстуру: ' + error.message, true); }
      finally { uploading = false; $('base-editor-apply').disabled = false; }
    };
    $('base-grid').addEventListener('pointerdown', event => {
      const key = event.target.dataset.cell; if (!key || event.button !== 0) return;
      event.preventDefault(); painting = !draft.cells.some(cell => cell.join(',') === key); paint(key, painting);
    });
    $('base-grid').addEventListener('pointerover', event => { if (painting !== null && event.buttons & 1 && event.target.dataset.cell) paint(event.target.dataset.cell, painting); });
    $('base-grid').addEventListener('keydown', event => {
      if (!['Enter', ' '].includes(event.key) || !event.target.dataset.cell) return;
      event.preventDefault(); const key = event.target.dataset.cell; paint(key, !draft.cells.some(cell => cell.join(',') === key));
    });
    window.addEventListener('pointerup', () => { painting = null; });
    window.addEventListener('resize', () => preview?.engine.resize());
    window.addEventListener('keydown', event => { if (!$('base-editor-backdrop').hidden && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); } }, true);
  }
  return { open, close, install };
}
