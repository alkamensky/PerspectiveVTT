import { VTTView } from './vtt.js';
import { createProjectState } from './core/project.js';
import { createCommands } from './core/commands.js';
import { loadProject } from './storage.js';
import { $ } from './ui/dom.js';
import { createFeedback } from './ui/feedback.js';
import { createPanels } from './ui/panels.js';
import { createCameraUI } from './ui/camera.js';
import { createSelectionUI } from './ui/selection.js';
import { createLibraryUI } from './ui/library.js';
import { createSceneEditor } from './ui/sceneEditor.js';
import { createSceneController } from './controllers/scenes.js';
import { createAssetController } from './controllers/assets.js';
import { createTools } from './ui/tools.js';
import { TableHistory } from './core/undo.js';
import { installUIEvents } from './ui/events.js';
import { createAssetAdd } from './ui/assetAdd.js';
import { initializeFolderStorage, installFolderLibrary } from './ui/folderLibrary.js';
import { installAssetDrag } from './ui/assetDrag.js';
import { createBaseEditor } from './ui/baseEditor.js';
import { installExtensions } from './ui/extensions.js';
import { installMultiplayer } from './ui/multiplayer.js';
import { createScenePicker } from './ui/scenePicker.js';
import { createGridEditor } from './ui/gridEditor.js';
import { createCharacters } from './ui/characters.js';
import { createPackageRuntime } from './scenes/runtime.js';

// Composition root: module dependencies are wired here, never through global functions.
export async function startApplication({ initializeStorage = initializeFolderStorage, session = { role: 'gm', playerId: 'local-gm' }, room = null } = {}) {
  await initializeStorage();
  const state = Object.assign(createProjectState(await loadProject()), {
    view: null, activeCategory: 'characters', shelfOpen: false,
    libraryCategory: 'scenes', toolMode: 'select', uiBusy: false, role: session.role,
  });
  // Future network host must supply authenticated identity and enforce this policy server-side.
  if (!['gm', 'player'].includes(session.role) || typeof session.playerId !== 'string' || !session.playerId) throw new Error('Некорректная сессия.');
  const identity = Object.seal({ role: session.role, playerId: session.playerId });
  let extensions, multiplayer;
  state.localHistory = new TableHistory();
  state.tableStep = 0;
  const commands = createCommands(state, (method, result, patch) => { extensions?.changed(method); multiplayer?.capture(method, result, patch); });
  const feedback = createFeedback(state);
  const localPersist = feedback.persist;
  feedback.persist = () => {
    if (!multiplayer?.connection?.applying) {
      multiplayer?.capture(); multiplayer?.connection?.flush();
      if (!state.view?.input?.draggingId && !state.view?.input?.rotatingId && !state.handleReadout) state.tableStep++;
    }
    localPersist();
  };
  if (identity.role === 'player') document.body?.classList.add('room-player');
  state.packages = createPackageRuntime({ state, commands, connection: () => multiplayer?.connection ?? room, persist: feedback.persist });
  installFolderLibrary({ state, notify: feedback.notify, flush: feedback.flush });
  const panels = createPanels({
    state,
    showCameraPanel: (...args) => cameraUI.showCameraPanel(...args),
  });
  const cameraUI = createCameraUI({
    state,
    notify: (...args) => feedback.notify(...args),
    refreshCameraBlock: (...args) => panels.refreshCameraBlock(...args),
    selectedRecord: (...args) => selectionUI.selectedRecord(...args),
    setPopover: (...args) => selectionUI.setPopover(...args),
  });
  const baseEditor = createBaseEditor({ state, notify: feedback.notify, refreshCameraBlock: panels.refreshCameraBlock });
  const selectionUI = createSelectionUI({
    state,
    commands,
    openBaseEditor: baseEditor.open,
    notify: (...args) => feedback.notify(...args),
    persist: (...args) => feedback.persist(...args),
    renderCameraControls: (...args) => cameraUI.renderCameraControls(...args),
    refreshCameraBlock: (...args) => panels.refreshCameraBlock(...args),
    showCameraPanel: (...args) => cameraUI.showCameraPanel(...args),
  });
  const libraryUI = createLibraryUI({
    state,
    commands,
    notify: (...args) => feedback.notify(...args),
    persist: (...args) => feedback.persist(...args),
    showAdd: (...args) => assetAdd.showAdd(...args),
    showCameraPanel: (...args) => cameraUI.showCameraPanel(...args),
    refreshCameraBlock: (...args) => panels.refreshCameraBlock(...args),
    activateAsset: (...args) => assetController.activateAsset(...args),
    changeTexture: (...args) => sceneController.changeTexture(...args),
    changeMap: (...args) => sceneController.changeMap(...args),
    addFigure: (...args) => sceneController.addFigure(...args),
    openScene: (...args) => sceneController.openScene(...args),
  });
  const sceneEditor = createSceneEditor({
    state,
    commands,
    setTool: (...args) => tools.setTool(...args),
    notify: (...args) => feedback.notify(...args),
    persist: (...args) => feedback.persist(...args),
    renderSceneLabels: (...args) => sceneController.renderSceneLabels(...args),
    renderShelf: (...args) => libraryUI.renderShelf(...args),
    renderLibrary: (...args) => libraryUI.renderLibrary(...args),
    importFile: (...args) => assetController.importFile(...args),
  });
  const sceneController = createSceneController({
    state,
    commands,
    setTool: (...args) => tools.setTool(...args),
    notify: (...args) => feedback.notify(...args),
    persist: (...args) => feedback.persist(...args),
    selectedRecord: (...args) => selectionUI.selectedRecord(...args),
    renderSelection: (...args) => selectionUI.renderSelection(...args),
    renderCameraControls: (...args) => cameraUI.renderCameraControls(...args),
    renderShelf: (...args) => libraryUI.renderShelf(...args),
    renderLibrary: (...args) => libraryUI.renderLibrary(...args),
  });
  const assetController = createAssetController({
    state,
    persist: feedback.persist,
    notify: (...args) => feedback.notify(...args),
    addFigure: (...args) => sceneController.addFigure(...args),
    openScene: (...args) => sceneController.openScene(...args),
    changeTexture: (...args) => sceneController.changeTexture(...args),
    changeMap: (...args) => sceneController.changeMap(...args),
    renderShelf: (...args) => libraryUI.renderShelf(...args),
    renderLibrary: (...args) => libraryUI.renderLibrary(...args),
  });
  const tools = createTools({ state, connection: () => multiplayer?.connection ?? room, notify: feedback.notify,
    persist: feedback.persist, refresh: selectionUI.renderSelection });
  state.characterManager = createCharacters({ state, persist: feedback.persist, notify: feedback.notify,
    refresh: async () => { await libraryUI.renderShelf(); if (!$('library-backdrop').hidden) await libraryUI.renderLibrary(); },
    importFile: (...args) => assetController.importFile(...args), openBaseEditor: baseEditor.open });
  const assetAdd = createAssetAdd({
    state,
    openBaseEditor: baseEditor.open,
    sceneForm: (...args) => sceneEditor.sceneForm(...args),
    saveSceneForm: (...args) => sceneEditor.saveSceneForm(...args),
    importFile: (...args) => assetController.importFile(...args),
    notify: feedback.notify,
    refreshCameraBlock: panels.refreshCameraBlock,
    renderLibrary: libraryUI.renderLibrary,
    libraryAction: libraryUI.libraryAction,
  });

  state.view = new VTTView($('render-canvas'), {
    role: identity.role,
    canTransform: id => identity.role === 'gm' || (!state.occupiedAvatars?.has(id) && commands.figure(id)?.kind !== 'map-tile'),
    onTransform: (id, patch) => commands.updateFigure(id, patch),
    onSelect: () => { selectionUI.renderSelection(); extensions?.selectionChanged(); },
    onModelReady: selectionUI.refreshClips,
    onTableFrame: tools.frame,
    onSelectionProjection: selectionUI.drawSelectionControls,
    onLabelsProjection: selectionUI.drawWorldLabels,
    onMoveEnd: () => feedback.persist(),
    onRotating: updateRotationField,
    onRotateEnd: () => { selectionUI.renderSelection(); feedback.persist(); },
    onError: message => feedback.notify(message, true),
    onCameraState: info => {
      multiplayer?.connection?.selectAvatar(info.perspective === 'game' ? info.followId : null);
      cameraUI.renderCameraControls(); extensions?.cameraChanged();
    },
    onFollowTransform: updateRotationField,
    onTransformEnd: id => {
      if (commands.figure(id)) { feedback.persist(); selectionUI.renderSelection(); }
    },
  });
  function updateRotationField(figure) {
    if (state.view.selectedId === figure.id && !$('object-popover').hidden) {
      $('object-rotation').value = Math.round(figure.rotation * 100) / 100;
    }
  }
  installUIEvents({
    state,
    commands,
    notify: (...args) => feedback.notify(...args),
    persist: (...args) => feedback.persist(...args),
    renderShelf: (...args) => libraryUI.renderShelf(...args),
    showLibrary: (...args) => libraryUI.showLibrary(...args),
    renderLibrary: (...args) => libraryUI.renderLibrary(...args),
    libraryAction: (...args) => libraryUI.libraryAction(...args),
    saveSceneForm: (...args) => sceneEditor.saveSceneForm(...args),
    showHelp: (...args) => panels.showHelp(...args),
    returnToTable: (...args) => cameraUI.returnToTable(...args),
    resetCamera: cameraUI.resetCamera,
    showCameraPanel: (...args) => cameraUI.showCameraPanel(...args),
    changeCameraMode: (...args) => cameraUI.changeCameraMode(...args),
    followSelected: (...args) => cameraUI.followSelected(...args),
    setTool: (...args) => tools.setTool(...args),
    renderSceneLabels: (...args) => sceneController.renderSceneLabels(...args),
    setPopover: (...args) => selectionUI.setPopover(...args),
    updateSelected: (...args) => selectionUI.updateSelected(...args),
    duplicateSelected: (...args) => sceneController.duplicateSelected(...args),
    deleteSelected: (...args) => sceneController.deleteSelected(...args),
    installFigureHandles: (...args) => selectionUI.installFigureHandles(...args),
    importFile: (...args) => assetController.importFile(...args),
    activateAsset: (...args) => assetController.activateAsset(...args),
    currentPlacement: (...args) => sceneController.currentPlacement(...args),
    rotateSelected: (...args) => selectionUI.rotateSelected(...args),
    installTableTools: tools.install,
    undoTable: tools.undo,
    closeAdd: assetAdd.closeAdd,
  });
  assetAdd.install();
  const gridEditor = createGridEditor({ state, commands, persist: feedback.persist, notify: feedback.notify,
    refreshCameraBlock: panels.refreshCameraBlock, renderSceneLabels: sceneController.renderSceneLabels,
    closeOtherPanels: () => { selectionUI.setPopover(false); cameraUI.showCameraPanel(false); } });
  gridEditor.install();
  const scenePicker = createScenePicker({ state, openScene: sceneController.openScene, showLibrary: libraryUI.showLibrary,
    refreshCameraBlock: panels.refreshCameraBlock, notify: feedback.notify });
  if (identity.role === 'player') { $('active-scene-button').disabled = true; $('duplicate-item').disabled = true; }
  baseEditor.install();
  installAssetDrag({ state, commands, persist: feedback.persist, notify: feedback.notify, activateAsset: assetController.activateAsset, showLibrary: libraryUI.showLibrary, refreshCameraBlock: panels.refreshCameraBlock, setTool: tools.setTool });
  await sceneController.openScene(state.project.activeId);
  if (!state.active) await sceneController.openScene(state.project.scenes[0].id);
  extensions = installExtensions({
    state, commands, session: identity, persist: feedback.persist, notify: feedback.notify,
    openScene: sceneController.openScene, refreshCameraBlock: panels.refreshCameraBlock,
    refresh: () => { selectionUI.renderSelection(); sceneController.renderSceneLabels(); libraryUI.renderShelf(); },
  });
  const disposeView = state.view.dispose.bind(state.view);
  multiplayer = installMultiplayer({
    state, session: identity, room, notify: feedback.notify, persist: feedback.persist, flush: feedback.flush,
    refresh: () => { sceneController.renderSceneLabels(); if (!(document.activeElement instanceof HTMLInputElement)) selectionUI.renderSelection(); if (identity.role === 'gm') libraryUI.renderShelf(); },
    refreshCameraBlock: panels.refreshCameraBlock, extensions: () => extensions,
  });
  state.view.dispose = () => { tools.dispose(); state.packages.dispose(); scenePicker.dispose(); selectionUI.dispose(); multiplayer.dispose(); extensions.dispose(); disposeView(); };
  tools.setTool('select');
  if (state.active.config.perspective !== 'package' && !sessionStorage.getItem('hollowtable-0.5-welcome')) {
    sessionStorage.setItem('hollowtable-0.5-welcome', '1');
    feedback.notify(state.view.is2d ? '2D: ЛКМ — токены, ПКМ — сдвиг карты, колесо — приближение.' : 'Обзор: WASD и колесо — движение, ЛКМ по полю — сдвиг, ПКМ — поворот взгляда.');
  }
  window.perspectiveDesktop?.onBeforeClose(async () => {
    if (state.uiBusy) throw new Error('Дождись завершения текущей операции и попробуй закрыть приложение снова.');
    multiplayer.capture();
    await multiplayer.connection?.waitForIdle();
    await feedback.flush();
  });
  const menuButton = $('return-main-menu');
  if (menuButton && window.perspectiveDesktop && identity.role === 'gm') {
    menuButton.hidden = false;
    menuButton.onclick = async () => {
      if (menuButton.disabled) return;
      menuButton.disabled = true;
      try { await window.perspectiveDesktop.backToMenu(); }
      catch (error) { feedback.notify(error.message, true); menuButton.disabled = false; }
    };
  }
  return { state, commands, extensions, multiplayer };
}
