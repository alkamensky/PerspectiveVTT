import test from 'node:test';
import assert from 'node:assert/strict';
import Babylon from 'babylonjs';
import 'babylonjs-loaders';
import { readFile } from 'node:fs/promises';
import { createProjectState, makeFigure } from '../src/core/project.js';
import { createCommands } from '../src/core/commands.js';
import { normalizeBase } from '../src/core/bases.js';

// Run actual Babylon meshes/cameras without a GPU or user browser storage.
const browserWindow = new EventTarget();
browserWindow.BABYLON = { ...Babylon, Engine: Babylon.NullEngine };
browserWindow.setTimeout = setTimeout;
globalThis.window = browserWindow;
globalThis.document = new EventTarget();
globalThis.document.pointerLockElement = null;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { VTTView } = await import('../src/vtt.js');
const { ExtensionOverlays } = await import('../src/view/extensionOverlays.js');
const { createRoomReconciler } = await import('../src/network/reconcile.js');
const { gridStrength } = await import('../src/view/surfaceGrid.js');

test('grid opacity follows the surface, even when a prop and character share a material', async () => {
  const { view, state } = fixture();
  try {
    await view.configure(state.active.config);
    const prop = makeFigure('stock', 'Crate', { x: 1, y: .8, z: 2 }, null, 'props');
    const character = makeFigure('stock', 'Scout', { x: 0, z: 0 });
    await view.addItem(prop);
    await view.addItem(character);
    const a = view.entries.get(prop.id).visual.getChildMeshes()[0];
    const b = view.entries.get(character.id).visual.getChildMeshes()[0];
    const ground = view.board.ground;
    assert.equal(gridStrength(view, ground), 1);
    const plugin = a.material.pluginManager.getPlugin('PerspectiveGrid');
    b.material = a.material;
    const draw = mesh => {
      const uniforms = {};
      plugin.hardBindForSubMesh({ updateFloat4: (name, ...values) => { uniforms[name] = values; } },
        view.scene, view.engine, mesh.subMeshes[0]);
      return uniforms.pvttStyle.slice(2);
    };
    assert.deepEqual(draw(a), [.1, .8]);
    assert.deepEqual(draw(b), [0, 0]);
    view.setGridVisible(false);
    assert.deepEqual(draw(a), [0, .8]);
    assert.equal(gridStrength(view, ground), 0);
    view.setGridVisible(true);
    assert.deepEqual(draw(a), [.1, .8]);
    await view.configure({ ...state.active.config, perspective: 'game' });
    assert.equal(gridStrength(view, view.board.ground), 0);
    assert.equal(draw(a)[0], 0);
  } finally { view.dispose(); }
});

test('remote grid visibility preserves the board, camera and active drag in both views', async () => {
  for (const perspective of ['2d', '3d']) {
    const { state, view } = fixture();
    try {
      state.view = view;
      state.active.config.perspective = perspective;
      await view.configure(state.active.config, true);
      const floor = view.board.ground, camera = view.scene.activeCamera;
      camera.position.x += 3;
      const position = camera.position.clone();
      const apply = createRoomReconciler({ state, refresh() {}, persist() {}, extensions: () => null,
        notify: message => assert.fail(message), refreshCameraBlock: () => view.setInputBlocked(!!state.networkLoading) });
      view.input.draggingId = state.active.figures[0].id;
      for (const visible of [false, true]) {
        const next = structuredClone(state.project);
        next.scenes[0].config.showGrid = visible;
        apply(next);
        assert.equal(view.config.showGrid, visible);
        if (view.is2d) assert.equal(view.board.gridLines.isVisible, visible);
        assert.equal(view.board.ground, floor);
        assert.ok(camera.position.equals(position));
        assert.equal(view.input.draggingId, state.active.figures[0].id);
      }
    } finally { view.dispose(); }
  }
});

test('room position packets preserve an active drag and its captured pointer', async () => {
  const { state, commands, view, canvas } = fixture(); state.view = view;
  const captures = new Set([7]); canvas.hasPointerCapture = id => captures.has(id); canvas.releasePointerCapture = id => captures.delete(id);
  try {
    await view.configure(state.active.config);
    const f = commands.addFigure(makeFigure('stock', 'Dragged', { x: .5, y: 0, z: .5 })); state.active.figures = [f]; await view.addItem(f); view.select(f.id);
    const reconcile = createRoomReconciler({ state, refresh() {}, persist() {}, extensions: () => null, notify: message => assert.fail(message), refreshCameraBlock: () => view.setInputBlocked(!!state.networkLoading) });
    view.input.draggingId = f.id; view.input.draggingPointer = 7;
    for (let x = 1.5; x < 10; x++) {
      const next = structuredClone(state.project); next.scenes[0].figures[0].position.x = x; reconcile(next);
      assert.equal(view.input.draggingId, f.id); assert.equal(captures.has(7), true);
      assert.equal(view.entries.get(f.id).root.position.x, x);
    }
  } finally { view.dispose(); }
});

test('a slow model cannot hold up movement, other figures or a removal', async () => {
  const { state, view } = fixture(); state.view = view;
  const slow = makeFigure('glb', 'Slow', { x: 0, z: 0 }, 'slow');
  const fast = state.active.figures[0];
  const gate = Promise.withResolvers();
  view.models.getContainer = () => gate.promise;
  const errors = [];
  try {
    await view.configure(state.active.config);
    await view.addItem(fast);
    const apply = createRoomReconciler({ state, refresh() {}, persist() {}, extensions: () => null, notify: m => errors.push(m), refreshCameraBlock() {} });
    state.active.figures.unshift(slow);
    apply(structuredClone(state.project));
    const moved = structuredClone(state.project);
    moved.scenes[0].figures[1].position.x = 6;
    apply(moved);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.entries.get(fast.id).root.position.x, 6);
    assert.ok(view.entries.has(state.active.figures[2].id));
    const removed = structuredClone(moved); removed.scenes[0].figures.shift();
    apply(removed);
    assert.equal(view.entries.has(slow.id), false);
    gate.resolve({});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, []);
  } finally { gate.resolve({}); view.dispose(); }
});

test('returning from a sized 2D map to 3D does not reset the camera or release a drag on every packet', async () => {
  const { state, view } = fixture(); state.view = view;
  try {
    await view.configure({ ...state.active.config, perspective: '2d', cellSize: .4, mapWidth: 18, mapHeight: 14 });
    await view.configure(state.active.config);
    const f = state.active.figures[0]; await view.addItem(f);
    const apply = createRoomReconciler({ state, refresh() {}, persist() {}, extensions: () => null, notify() {}, refreshCameraBlock: () => view.setInputBlocked(!!state.networkLoading) });
    view.input.draggingId = f.id;
    const next = structuredClone(state.project); next.scenes[0].figures[0].position.x = 8;
    apply(next);
    assert.equal(view.input.draggingId, f.id);
    assert.equal(view.entries.get(f.id).root.position.x, 8);
  } finally { view.dispose(); }
});

test('remote previews move only the rendered root and expire back to the last saved pose', async () => {
  const { state, view } = fixture();
  try {
    const f = state.active.figures[0];
    await view.addItem(f);
    const entry = view.entries.get(f.id), before = f.position.x;
    view.models.previewMotion({ id: f.id, position: { x: 4, y: 1, z: 0 }, rotation: 90, sequence: 3 });
    view.models.tickMotion(.06);
    assert.equal(entry.root.position.x, 4);
    assert.equal(entry.record.position.x, before);
    assert.equal(f.position.x, before);
    view.models.confirmMotion(f.id, 2);
    view.models.previewMotion({ id: f.id, position: { x: 5, y: 1, z: 0 }, rotation: 90, sequence: 4 });
    view.models.confirmMotion(f.id, 3);
    view.updateItem({ ...f, position: { x: 1, y: 0, z: 0 } });
    assert.equal(entry.root.position.x, 4);
    view.models.tickMotion(.02);
    assert.ok(entry.root.position.x > 4);
    view.models.tickMotion(2);
    assert.equal(entry.root.position.x, 1);
  } finally { view.dispose(); }
});

test('an over-budget GLB becomes a movable stock miniature with no stale loading marker', async () => {
  const { view } = fixture();
  try {
    view.models.getContainer = async () => { throw Object.assign(Error('limit'), { placeholder: true }); };
    const f = makeFigure('glb', 'Large', { x: 2, z: 1 }, 'over-budget');
    await view.addItem(f);
    const entry = view.entries.get(f.id);
    assert.ok(entry.ring && entry.nativeBounds);
    assert.ok(entry.visual.getChildMeshes().length > 1);
    assert.equal(view.scene.getMeshByName('loading-model'), null);
    view.updateItem({ ...f, position: { x: 4, y: 0, z: 1 } });
    assert.equal(entry.root.position.x, 4);
  } finally { view.dispose(); }
});

test('duplicate GLBs share a pending parse and can move before their geometry is ready', async () => {
  const { view } = fixture();
  const gate = Promise.withResolvers(); let parses = 0;
  view.models.loadContainer = async () => { parses++; return gate.promise; };
  const first = makeFigure('glb', 'One', { x: 2, z: 1 }, 'same');
  const second = makeFigure('glb', 'Two', { x: 3, z: 1 }, 'same');
  const jobs = Promise.allSettled([view.addItem(first), view.addItem(second)]);
  try {
    const root = view.entries.get(first.id).root;
    assert.equal(root.position.x, 2);
    assert.ok(root.getChildMeshes().some(m => m.metadata?.figureId === first.id));
    assert.ok(root.getChildMeshes()[0].material?.disableLighting, 'Temporary model stays visible on bright terrain');
    view.updateItem({ ...first, position: { x: 7, y: 0, z: 0 } });
    gate.resolve({ instantiateModelsToScene: () => ({ rootNodes: [], animationGroups: [], dispose() {} }), dispose() {} });
    assert.deepEqual((await jobs).map(job => job.status), ['fulfilled', 'fulfilled']);
    assert.equal(parses, 1);
    assert.equal(root.position.x, 7);
    assert.equal(root.getChildMeshes().length, 1, 'Only the selection ring remains with an empty model');
  } finally { gate.resolve({ dispose() {} }); await jobs; view.dispose(); }
});

test('replaced asynchronous model loads cannot resurrect a second miniature or ring', async () => {
  const { view } = fixture(); const pending = []; let instances = 0;
  view.models.getContainer = () => new Promise(resolve => pending.push(resolve));
  const container = { instantiateModelsToScene() { instances++; return { rootNodes: [], animationGroups: [], dispose() {} }; } };
  const f = makeFigure('glb', 'Loading', { x: .5, y: 0, z: .5 }, 'model');
  try {
    const old = view.addItem(f), current = view.addItem(f);
    view.updateItem({ ...f, position: { x: 8.5, y: 0, z: .5 } });
    pending[1](container); await current; pending[0](container); await old;
    assert.equal(instances, 1);
    assert.equal(view.scene.meshes.filter(m => m.name === `ring-${f.id}`).length, 1);
    assert.equal(view.scene.transformNodes.filter(n => n.name === `figure:${f.id}`).length, 1);
    assert.equal(view.entries.get(f.id).root.position.x, 8.5);
    assert.equal(view.entries.get(f.id).record.position.x, 8.5);
  } finally { view.dispose(); }
});

test('hidden models remain ghosted and selectable for GM; locked follow movement does not translate them',async()=>{
  const {state,commands,view}=fixture();view.callbacks.role='gm';view.canvas.clientWidth=800;view.canvas.clientHeight=600;
  try{
    await view.configure(state.active.config,true);
    const figure=commands.addFigure({...makeFigure('stock','Ghost',{x:1.5,y:0,z:1.5}),visible:false,locked:true,label:'Secret'});
    await view.addItem(figure);const entry=view.entries.get(figure.id);assert.equal(entry.root.isEnabled(),true);
    assert.ok(entry.visual.getChildMeshes().every(m=>m.visibility===.3));
    view.updateItem({...figure, placementPreview:true});
    assert.equal(entry.root.isEnabled(),false);
    view.updateItem(figure);
    view.select(figure.id);assert.equal(view.selectedId,figure.id);assert.equal(entry.record.label,'Secret');
    view.setCameraMode('follow',figure.id);view.handleKey({code:'KeyW'},true);view.tickCamera(.2);view.handleKey({code:'KeyW'},false);
    assert.deepEqual(figure.position,{x:1.5,y:0,z:1.5});
    view.callbacks.role='player';view.updateItem(figure);assert.equal(entry.root.isEnabled(),false);assert.equal(view.labelsProjection().length,0);
  }finally{view.dispose();}
});

test('player movement packets preserve an uncommitted grid preview', async () => {
  const { state, commands, view } = fixture(); state.view = view;
  try {
    state.active.config.perspective = '2d'; await view.configure(state.active.config);
    const figure = commands.addFigure(makeFigure('stock', 'Shared', { x: 0, z: 0 })); state.active.figures = [figure]; await view.addItem(figure);
    state.gridModal = true; state.gridBaseConfig = { ...view.config };
    view.setGridSettings({ cellSize: .25, grid: 'hex', mapWidth: 24, mapHeight: 16 });
    const reconcile = createRoomReconciler({ state, refresh() {}, persist() {}, extensions: () => null, notify: message => assert.fail(message), refreshCameraBlock() {} });
    const next = structuredClone(state.project); next.scenes[0].figures[0].position.x = 3;
    reconcile(next);
    assert.equal(view.config.cellSize, .25); assert.equal(view.config.grid, 'hex');
    assert.equal(view.entries.get(figure.id).root.position.x, 3);
    assert.equal(state.active.config.cellSize, undefined, 'Preview is not persisted');
  } finally { view.dispose(); }
});

function fixture() {
  const state = createProjectState(null);
  const commands = createCommands(state);
  commands.openScene(state.project.activeId);
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  const transforms = [];
  const view = new VTTView(canvas, {
    onTransform(id, patch) {
      transforms.push({ id, patch });
      return commands.updateFigure(id, patch);
    },
  });
  view.engine.stopRenderLoop();
  return { state, commands, view, transforms, canvas };
}

test('game camera sees through the avatar, moves without snapping and restores the miniature on exit', async () => {
  const { state, view } = fixture();
  try {
    const [f, other] = state.active.figures;
    await view.configure({ ...state.active.config, perspective: 'game', snap: false }, true);
    await view.addItem(f); await view.addItem(other);
    const entry = view.entries.get(f.id), camera = view.scene.activeCamera;
    assert.equal(view.cameraInfo().perspective, 'game');
    assert.ok(view.board.ground.material.diffuseColor.r < .5, 'The untextured game floor should not wash out the figures');
    assert.ok(view.setCameraMode('follow', f.id));
    assert.equal(entry.root.isEnabled(), false);
    assert.equal(view.entries.get(other.id).root.isEnabled(), true);
    assert.equal(camera.position.x, f.position.x);
    assert.equal(camera.position.z, f.position.z);
    assert.ok(camera.position.y > 1);
    view.handleKey({ code: 'KeyW' }, true); view.tickCamera(.05); view.handleKey({ code: 'KeyW' }, false);
    assert.equal(camera.position.z, f.position.z);
    assert.notEqual(f.position.z % 1, -.5);
    view.camera.rotateView(100, 10000);
    assert.ok(f.rotation > 0 && camera.rotation.x < Math.PI / 2);
    assert.equal(entry.root.isEnabled(), false);
    view.returnToTable();
    assert.ok(entry.root.isEnabled());
    assert.equal(view.setCameraMode('follow', 'unknown'), false);
    view.updateItem({ ...f, locked: true });
    assert.equal(view.setCameraMode('follow', f.id), false);
  } finally { view.dispose(); }
});

test('game flyover animates the camera without moving figures and exits on a scene change', async () => {
  const { state, view, transforms } = fixture();
  try {
    assert.equal(view.setCameraMode('cinematic'), false);
    await view.configure({ ...state.active.config, perspective: 'game', cinematic: true }, true);
    assert.equal(view.cameraInfo().mode, 'cinematic');
    const camera = view.scene.activeCamera, before = camera.position.clone();
    view.handleKey({ code: 'KeyW' }, true); view.tickCamera(.5);
    assert.ok(Babylon.Vector3.Distance(before, camera.position) > .1);
    assert.equal(transforms.length, 0);
    view.returnToTable();
    assert.equal(view.cameraInfo().mode, 'free');
    assert.equal(view.setCameraMode('cinematic'), true);
    await view.configure(state.active.config, true);
    assert.equal(view.cameraInfo().mode, 'free');
    assert.equal(view.cameraInfo().perspective, '3d');
  } finally { view.dispose(); }
});

test('extension overlays attach to figures, replace by namespace and dispose meshes/materials independently', async () => {
  const { commands, view } = fixture(); const overlays = new ExtensionOverlays(view);
  try {
    const f = commands.addFigure(makeFigure('stock', 'Marker', { x: 3, y: 0, z: 4 })); await view.addItem(f);
    const marker = { id: 'aura', shape: 'ring', color: '#55aaff', opacity: .5, radius: 2, position: { x: 0, y: .05, z: 0 }, figureId: f.id };
    overlays.set('com.one', [marker]); overlays.set('com.two', [{ ...marker, shape: 'sphere' }]);
    const first = overlays.groups.get('com.one')[0], second = overlays.groups.get('com.two')[0];
    assert.equal(first.mesh.parent, view.entries.get(f.id).root); assert.equal(first.mesh.isPickable, false);
    view.updateItem(commands.updateFigure(f.id, { position: { x: 8, y: 0, z: 5 } }));
    first.mesh.computeWorldMatrix(true); assert.equal(first.mesh.getAbsolutePosition().x, 8);
    overlays.set('com.one', []);
    assert.equal(first.mesh.isDisposed(), true); assert.equal(view.scene.materials.includes(first.material), false);
    assert.equal(second.mesh.isDisposed(), false);
    overlays.dispose(); assert.equal(second.mesh.isDisposed(), true); assert.equal(overlays.groups.size, 0);
  } finally { overlays.dispose(); view.dispose(); }
});

test('space background is shared across scenes, follows camera and never becomes a picking surface', async () => {
  const { state, view } = fixture();
  await view.configure(state.active.config, true);
  const sky = view.environment.mesh, texture = view.environment.texture;
  try {
    assert.equal(sky.infiniteDistance, true); assert.equal(sky.isPickable, false);
    assert.equal(sky.metadata?.surface, undefined); assert.equal(sky.metadata?.figureId, undefined);
    assert.equal(sky.material.disableDepthWrite, true);
    await view.configure(state.active.config, true);
    await view.configure({ ...state.active.config, cols: 32, grid: 'hex' }, true);
    assert.equal(view.environment.mesh, sky); assert.equal(view.environment.texture, texture);
  } finally { view.dispose(); }
  assert.equal(sky.isDisposed(), true);
});

test('right-drag keeps north up and east right on a 2D table across camera rounding boundaries', async () => {
  const { state, view, canvas } = fixture();
  try {
    canvas.clientWidth = 1280; canvas.clientHeight = 800;
    await view.configure({ ...state.active.config, perspective: '2d', cols: 24, rows: 16 }, true);
    // Reproduce Firefox's tiny negative Z component when looking straight down.
    view.scene.activeCamera.rotation.x += Number.EPSILON;
    const viewport = new Babylon.Viewport(0, 0, 1280, 800);
    const point = new Babylon.Vector3(2.3, 0, 2.3);
    const pointer = (type, x, y) => canvas.dispatchEvent(Object.assign(new Event(type),
      { pointerId: 7, button: 2, buttons: type === 'pointerup' ? 0 : 2, clientX: x, clientY: y }));
    pointer('pointerdown', 560, 280);
    for (let i = 1; i <= 96; i++) {
      pointer('pointermove', 560 + i, 280 + 2 * i);
      view.scene.updateTransformMatrix();
      const p = Babylon.Vector3.Project(point, Babylon.Matrix.Identity(), view.scene.getTransformMatrix(), viewport);
      assert.ok(Math.abs(p.x - (740 + i)) < .001 && Math.abs(p.y - (300 + 2 * i)) < .001,
        `Map point jumped to (${p.x}, ${p.y}) on step ${i}`);
    }
    pointer('pointerup', 656, 472);
  } finally { view.dispose(); }
});

test('2D uses an orthographic camera, pans and zooms without tilt, and represents GLB figures without loading their models', async () => {
  const { state, view } = fixture();
  try {
    await view.configure({ ...state.active.config, perspective: '2d' }, true);
    assert.equal(view.scene.activeCamera.mode, Babylon.Camera.ORTHOGRAPHIC_CAMERA);
    assert.equal(view.environment, null, 'Opening a 2D table must not allocate a 3D sky');
    assert.equal(view.board.board.isVisible, false);
    let modelLoads = 0;
    view.models.getContainer = async () => { modelLoads++; throw new Error('Must not load GLB in 2D'); };
    const record = makeFigure('glb', 'Original miniature', { x: 2.5, y: 2, z: 3.5 }, 'unloaded-model');
    record.elevation = 4; record.extensionData = { example: { hp: 17 } };
    const before = structuredClone(record);
    await view.addItem(record);
    assert.equal(modelLoads, 0); assert.equal(view.entries.get(record.id).isToken, true);
    assert.equal(view.entries.get(record.id).root.position.y, 0);
    assert.deepEqual(record, before, 'The original 3D state is preserved');
    const camera = view.scene.activeCamera, rotation = camera.rotation.clone(), span = view.camera.flatSpan;
    view.camera.panView(60, 30);
    assert.notEqual(camera.position.x, 0);
    view.camera.zoomView(-100); assert.ok(view.camera.flatSpan < span);
    view.camera.rotateView(15, 20); view.camera.orbitView(20, 10, Babylon.Vector3.Zero());
    assert.deepEqual(camera.rotation.asArray(), rotation.asArray());
    assert.equal(view.setCameraMode('follow', record.id), false);
    view.handleKey({ code: 'KeyQ' }, true); view.tickCamera(.1); assert.equal(camera.position.y, 100);
  } finally { view.dispose(); }
});

test('changing scene perspective rebuilds only its visuals and legacy scenes return to 3D', async () => {
  const { state, view } = fixture();
  try {
    const record = makeFigure('stock', 'Shared figure', { x: 1, y: 0, z: 2 });
    await view.configure(state.active.config); await view.addItem(record);
    assert.notEqual(view.entries.get(record.id).isToken, true);
    await view.configure({ ...state.active.config, perspective: '2d' }, true);
    assert.equal(view.entries.get(record.id).isToken, true);
    const legacy = { ...state.active.config }; delete legacy.perspective;
    await view.configure(legacy, true);
    assert.equal(view.is2d, false); assert.equal(view.scene.activeCamera.mode, Babylon.Camera.PERSPECTIVE_CAMERA);
    assert.notEqual(view.entries.get(record.id).isToken, true);
    assert.deepEqual(view.entries.get(record.id).record.position, record.position);
    assert.equal(view.environment.mesh.isEnabled(), true);
  } finally { view.dispose(); }
});

test('bases lift miniature visuals, follow transforms, survive copying and release resources', async () => {
  const { commands, view } = fixture();
  try {
    const record = commands.addFigure({ ...makeFigure('stock', 'Based', { x: 2, y: 0, z: 3 }), base: normalizeBase({ height: .23 }) });
    await view.addItem(record);
    const entry = view.entries.get(record.id);
    assert.equal(entry.baseMesh.parent, entry.root);
    assert.equal(entry.baseMesh.metadata.figureId, record.id);
    assert.equal(entry.miniature.position.y, .23);
    assert.equal(entry.baseMaterial.diffuseTexture.name, 'mahogany');
    view.updateItem(commands.updateFigure(record.id, { base: { ...record.base, shape: 'custom', cells: [[0, 0], [1, 0]] } }));
    entry.baseMesh.computeWorldMatrix(true);
    assert.ok(Math.abs(entry.baseMesh.getBoundingInfo().boundingBox.centerWorld.x - entry.root.position.x) < 1e-6);
    assert.equal(entry.miniature.position.x, 0);
    assert.equal(entry.miniature.position.z, 0);
    const mesh = entry.baseMesh;
    view.updateItem(commands.updateFigure(record.id, { rotation: 50, scale: 2, position: { x: 4, y: 1, z: 2 } }));
    assert.equal(entry.baseMesh, mesh, 'Moving a figure must not rebuild base geometry');
    assert.equal(entry.root.scaling.x, 2);
    const copy = commands.addFigure({ ...record, id: 'base-copy' });
    copy.base.cells.push([1, 0]);
    assert.equal(record.base.cells.length, 2, 'Base parameters are independent in copies');
    view.updateItem(commands.updateFigure(record.id, { base: { ...record.base, shape: 'custom', grid: 'hex', cells: [[0, 0], [1, 0]] } }));
    assert.equal(mesh.isDisposed(), true);
    assert.ok(entry.baseBounds.width > 1);
    view.updateItem(commands.updateFigure(record.id, { base: { ...record.base, enabled: false } }));
    assert.equal(entry.baseMesh, null); assert.equal(entry.miniature.position.y, 0);
    view.updateItem(commands.updateFigure(record.id, { base: { ...record.base, enabled: true } }));
    const last = entry.baseMesh; view.removeItem(record.id);
    assert.equal(last.isDisposed(), true);
  } finally { view.dispose(); }
});

test('body height changes independently of base dimensions and existing instance scale', async () => {
  const { commands, view } = fixture();
  try {
    const record = commands.addFigure({ ...makeFigure('stock', 'Sized', { x: 0, y: 0, z: 0 }), base: normalizeBase(), modelSize: { axis: 'height', value: 1 } });
    await view.addItem(record);
    const entry = view.entries.get(record.id), base = entry.baseMesh;
    assert.ok(Math.abs(entry.bodySize.height - 1) < 1e-6);
    const width = entry.bodySize.width;
    view.updateItem(commands.updateFigure(record.id, { modelSize: { axis: 'height', value: 3 } }));
    assert.ok(Math.abs(entry.bodySize.height - 3) < 1e-6);
    assert.ok(Math.abs(entry.bodySize.width - width * 3) < 1e-6);
    assert.equal(entry.baseMesh, base);
    assert.equal(entry.baseBounds.width, 1.35);
    assert.equal(entry.miniature.position.y, record.base.height);
    assert.equal(entry.root.scaling.x, 1);
  } finally { view.dispose(); }
});

test('placed base uses footprint snapping during pointer drag and after follow movement', async () => {
  const { state, commands, view } = fixture();
  try {
    await view.configure(state.active.config, true);
    const figure = commands.addFigure({ ...makeFigure('stock', 'Two cells', { x: 0, y: 0, z: 0 }), base: normalizeBase({ shape: 'custom', cells: [[0, 0], [1, 0]] }) });
    await view.addItem(figure);
    view.input.draggingId = figure.id; view.input.getSurfacePoint = () => ({ x: 2.2, y: 0, z: 1.2 });
    view.scene.onPointerObservable.notifyObservers({ type: Babylon.PointerEventTypes.POINTERMOVE, event: { clientX: 400, clientY: 300 } });
    assert.deepEqual(figure.position, { x: 2, y: 0, z: 1.5 });
    view.input.endDrag(); view.setCameraMode('follow', figure.id);
    view.updateItem(commands.updateFigure(figure.id, { position: { x: -2.2, y: 0, z: 1.2 } }));
    view.camera.movedFollow = true; view.camera.finalizeFollowMovement();
    assert.deepEqual(figure.position, { x: -2, y: 0, z: 1.5 });
  } finally { view.dispose(); }
});

test('real 3D transforms reach commands, survive scene reload and keep rendering records isolated', async () => {
  const { state, commands, view, transforms } = fixture();
  try {
    await view.configure(state.active.config, true);
    const record = commands.addFigure(makeFigure('robot', 'Robot', { x: 0, y: 0, z: 0 }));
    await view.addItem(record);
    view.select(record.id);
    assert.notEqual(view.entries.get(record.id).record, record);
    assert.equal(view.rotateFigure(record.id, 45), true);
    assert.equal(commands.figure(record.id).rotation, 45);
    assert.equal(transforms.length, 1);
    assert.equal(view.setCameraMode('follow', record.id), true);
    view.handleKey({ code: 'KeyW' }, true);
    view.tickCamera(0.1);
    view.handleKey({ code: 'KeyW', ctrlKey: true }, false);
    assert.equal(view.camera.keysDown.has('KeyW'), false);
    assert.ok(transforms.some(event => event.patch.position));
    assert.deepEqual(view.entries.get(record.id).record.position, record.position);
    assert.equal(view.returnToTable(), true);
    assert.equal(view.returnToTable(), false);
    assert.equal(view.cameraInfo().mode, 'free');
    assert.equal(view.setCameraMode('free'), true);
    view.setObserverFlightMode('look');
    assert.equal(view.cameraInfo().observerFlightMode, 'look');
    view.clearItems();
    await view.configure({ ...state.active.config, grid: 'hex' }, true);
    await view.addItem(record);
    assert.equal(view.entries.get(record.id).record.rotation, 45);
    assert.deepEqual(view.entries.get(record.id).record.position, record.position);
  } finally { view.dispose(); }
});

test('rejected transforms do not change rendered objects; disposing removes native input listeners', async () => {
  const { commands, view, canvas } = fixture();
  const record = commands.addFigure(makeFigure('stock', 'Figure', { x: 0, z: 0 }));
  await view.addItem(record);
  view.callbacks.onTransform = () => null;
  view.rotateFigure(record.id, 90);
  assert.equal(view.entries.get(record.id).record.rotation, 0);
  let looks = 0;
  view.camera.releaseLook = () => looks++;
  view.dispose();
  const afterDispose = looks;
  canvas.dispatchEvent(new Event('pointerup'));
  window.dispatchEvent(new Event('pointerup'));
  document.dispatchEvent(new Event('mousemove'));
  assert.equal(looks, afterDispose);
});

test('GLB clones retain independent animations after a sibling is removed', async () => {
  const { commands, view } = fixture();
  try {
    const bytes = await readFile(new URL('../examples/demo-animated-robot.glb', import.meta.url));
    const container = await Babylon.SceneLoader.LoadAssetContainerAsync(
      '', 'data:model/gltf-binary;base64,' + bytes.toString('base64'), view.scene, undefined, '.glb');
    container.removeAllFromScene();
    view.models.modelTemplates.set('demo', container);
    const first = commands.addFigure(makeFigure('glb', 'First', { x: 0, z: 0 }, 'demo'));
    const second = commands.addFigure(makeFigure('glb', 'Second', { x: 2, z: 0 }, 'demo'));
    await view.addItem(first);
    await view.addItem(second);
    const a = view.entries.get(first.id), b = view.entries.get(second.id);
    assert.ok(Babylon.Vector3.Distance(a.visual.position, b.visual.position) < .001, 'Movement while loading must not alter model centering');
    assert.equal(view.animationNames(first.id).length, 2);
    assert.notEqual(view.entries.get(first.id).animations[0], view.entries.get(second.id).animations[0]);
    assert.equal(view.playAnimation(first.id, view.animationNames(first.id)[0]), true);
    view.removeItem(first.id);
    assert.equal(view.playAnimation(second.id, view.animationNames(second.id)[0]), true);
    b.animations[1].name = b.animations[0].name;
    assert.equal(view.playAnimation(second.id, 1), true);
    assert.equal(b.animations[0].isPlaying, false);
    assert.equal(b.animations[1].isPlaying, true);
    assert.equal(view.playAnimation(second.id, 2), false);
    assert.equal(view.entries.get(second.id).root.isDisposed(), false);
    await view.setMap('demo');
    assert.ok(view.board.mapEntry);
    await view.setMap(null);
    assert.equal(view.board.mapEntry, null);
  } finally { view.dispose(); }
});

test('unified overview supports keyboard, wheel and pan without switching modes or changing figures', async () => {
  const { state, view } = fixture();
  try {
    await view.configure(state.active.config, true);
    const camera = view.camera.freeCamera;
    assert.equal(view.cameraInfo().mode, 'free');
    const before = camera.position.clone();
    assert.equal(view.handleKey({ code: 'KeyW' }, true), true);
    view.tickCamera(0.1);
    view.handleKey({ code: 'KeyW' }, false);
    assert.ok(Babylon.Vector3.Distance(before, camera.position) > 0.1);
    const afterKeyboard = camera.position.clone();
    const speed = view.camera.observerSpeed;
    view.camera.zoomView(-100);
    assert.ok(Babylon.Vector3.Distance(afterKeyboard, camera.position) > 0.1);
    assert.equal(view.camera.observerSpeed, speed);
    const beforePan = camera.position.clone();
    const rotation = camera.rotation.clone();
    view.camera.panView(40, 15, 20);
    assert.ok(Babylon.Vector3.Distance(beforePan, camera.position) > 0.1);
    assert.ok(camera.rotation.equals(rotation));
    const beforeLook = camera.position.clone();
    view.camera.rotateView(50, 20);
    assert.ok(camera.position.equals(beforeLook));
    assert.ok(!camera.rotation.equals(rotation));
    view.setInputBlocked(true);
    const blocked = camera.position.clone();
    view.camera.zoomView(-100);
    view.camera.panView(40, 15, 20);
    assert.equal(view.handleKey({ code: 'KeyW' }, true), false);
    view.tickCamera(0.1);
    assert.ok(camera.position.equals(blocked));
  } finally { view.dispose(); }
});

test('middle-button drag orbits a fixed pivot, preserves radius and releases on cancel or blocking', async () => {
  const { state, view, canvas, transforms } = fixture();
  function pointer(type, properties) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 7, button: 1, buttons: 4, clientX: 400, clientY: 300, ...properties });
    canvas.dispatchEvent(event); return event;
  }
  try {
    await view.configure(state.active.config, true);
    const pivot = new Babylon.Vector3(1, 0, 2);
    view.input.pointFromClient = () => pivot.clone();
    const camera = view.camera.freeCamera, before = camera.position.clone();
    const radius = Babylon.Vector3.Distance(before, pivot);
    assert.equal(pointer('pointerdown').defaultPrevented, true);
    assert.ok(camera.position.equals(before), 'Pressing middle button must not move camera');
    pointer('pointermove', { clientX: 470, clientY: 325 });
    assert.ok(Babylon.Vector3.Distance(before, camera.position) > 1);
    assert.ok(Math.abs(Babylon.Vector3.Distance(camera.position, pivot) - radius) < 1e-5);
    camera.computeWorldMatrix(true);
    assert.ok(Babylon.Vector3.Dot(camera.getForwardRay().direction, pivot.subtract(camera.position).normalize()) > .9999);
    assert.equal(transforms.length, 0);
    pointer('pointercancel');
    const after = camera.position.clone();
    pointer('pointermove', { clientX: 550 });
    assert.ok(camera.position.equals(after));
    pointer('pointerdown'); view.setInputBlocked(true);
    assert.equal(view.input.orbitPointerId, null);
    pointer('pointermove', { clientX: 600 });
    assert.ok(camera.position.equals(after));
    view.setInputBlocked(false); pointer('pointerdown');
    window.dispatchEvent(Object.assign(new Event('pointerup'), { button: 1 }));
    assert.equal(view.input.orbitPointerId, null);
  } finally { view.dispose(); }
});

test('keyboard translation accelerates to 2.5x speed, stops immediately and restarts from zero', async () => {
  const { state, view } = fixture();
  try {
    await view.configure(state.active.config, true);
    const camera = view.camera.freeCamera;
    camera.position.set(0, 5, 0); view.camera.freeYaw = view.camera.freePitch = 0;
    view.handleKey({ code: 'KeyW' }, true);
    view.tickCamera(.05); const start = camera.position.z;
    for (let i = 0; i < 10; i++) view.tickCamera(.05);
    const cruising = camera.position.z; view.tickCamera(.1);
    assert.ok(start > 0 && start < .1);
    assert.ok(Math.abs(camera.position.z - cruising - 1.5) < 1e-6);
    view.handleKey({ code: 'KeyW' }, false);
    const stopped = camera.position.clone(); view.tickCamera(.1);
    assert.ok(camera.position.equals(stopped));
    view.handleKey({ code: 'KeyW' }, true); view.tickCamera(.05);
    assert.ok(Math.abs(camera.position.z - stopped.z - start) < 1e-6);
    view.setInputBlocked(true); assert.equal(view.camera.movementElapsed, 0);
    view.setInputBlocked(false); view.handleKey({ code: 'KeyE' }, true); view.tickCamera(.05);
    assert.ok(Math.abs(camera.position.y - 5 - start) < 1e-6);
  } finally { view.dispose(); }
});
