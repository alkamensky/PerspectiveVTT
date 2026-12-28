import { $ } from './dom.js';

export function installUIEvents({
  state,
  commands,
  notify,
  persist,
  renderShelf,
  showLibrary,
  renderLibrary,
  libraryAction,
  saveSceneForm,
  showHelp,
  returnToTable,
  resetCamera,
  showCameraPanel,
  changeCameraMode,
  followSelected,
  setTool,
  renderSceneLabels,
  setPopover,
  updateSelected,
  duplicateSelected,
  deleteSelected,
  installFigureHandles,
  importFile,
  activateAsset,
  currentPlacement,
  rotateSelected,
  installTableTools,
  undoTable,
  closeAdd,
}) {

  function events() {
    document.querySelectorAll('[data-category]').forEach(b => b.onclick = () => { const cat = b.dataset.category; state.shelfOpen = state.activeCategory === cat ? !state.shelfOpen : true; state.activeCategory = cat; renderShelf(); });
    $('dock-library').onclick = () => showLibrary(true);
    $('package-library').onclick = () => showLibrary(true, 'scenes');
    $('close-library').onclick = () => showLibrary(false);
    $('library-search').addEventListener('input', () => renderLibrary());
    $('library-sort').onchange = () => renderLibrary();
    $('library-backdrop').onclick = e => { if (e.target === $('library-backdrop')) showLibrary(false); };
    document.querySelectorAll('[data-library-category]').forEach(b => b.onclick = () => { state.libraryCategory = b.dataset.libraryCategory; renderLibrary(); });
    $('library-body').addEventListener('click', e => { const btn = e.target.closest('[data-action]'); if (btn && !btn.disabled) libraryAction(btn).catch(err => notify(err.message, true)); });
    $('library-body').addEventListener('submit', e => { if (!['new-scene-form','edit-scene-form'].includes(e.target.id)) return; e.preventDefault(); saveSceneForm(e.target, e.target.id === 'edit-scene-form').catch(err => notify(err.message,true)); });
    $('help-button').onclick = () => showHelp(true);
    $('close-help').onclick = $('help-done').onclick = () => showHelp(false);
    $('help-backdrop').onclick = e => { if (e.target === $('help-backdrop')) showHelp(false); };
    $('camera-reset').onclick = resetCamera;
    $('camera-exit').onclick = returnToTable;
    $('game-enter').onclick = () => { setPopover(false); setTool('select'); changeCameraMode('follow', $('game-avatar').value); };
    $('game-flight').onclick = () => { setPopover(false); setTool('select'); changeCameraMode('cinematic'); };
    $('open-camera-menu').onclick = () => showCameraPanel($('camera-panel').hidden);
    $('close-camera-menu').onclick = () => showCameraPanel(false);
    document.querySelectorAll('[data-camera-mode]').forEach(button => button.onclick = () => changeCameraMode(button.dataset.cameraMode));
    document.querySelectorAll('[data-observer-flight]').forEach(button => button.onclick = () => {
      if (!state.view.setObserverFlightMode(button.dataset.observerFlight)) return;
      notify(state.view.cameraInfo().observerFlightMode === 'look'
        ? 'Обзор: W/S летят в направлении взгляда, A/D — в стороны.'
        : 'Обзор: WASD двигают камеру горизонтально.');
    });
    $('camera-follow-action').onclick = () => changeCameraMode('follow');
    $('camera-target').onchange = () => { $('camera-follow-action').disabled = !$('camera-target').value; };
    $('camera-pointer-lock').onclick = () => {
      showCameraPanel(false);
      state.view.requestMouseLock();
    };
    $('handle-follow').onclick = followSelected;
    document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
    $('toggle-grid').onclick = () => { commands.updateConfig({ showGrid: !(state.active.config.showGrid !== false) }); state.view.setGridVisible(state.active.config.showGrid); renderSceneLabels(); persist(); };
    $('toggle-snap').onclick = () => { commands.updateConfig({ snap: !(state.active.config.snap !== false) }); state.view.config.snap = state.active.config.snap; renderSceneLabels(); persist(); };
    $('selected-edit').onclick = () => setPopover(true);
    $('close-properties').onclick = () => setPopover(false);
    $('selected-dismiss').onclick = () => state.view.select(null);
    $('object-name').onchange = e => updateSelected('name', e.target.value.trim() || 'Миниатюра');
    $('object-scale').onchange = e => updateSelected('scale', Math.min(20, Math.max(0.1, Number(e.target.value) || 1)));
    $('object-rotation').onchange = e => updateSelected('rotation', Math.round(Number(e.target.value) || 0));
    $('object-elevation').onchange = e => updateSelected('elevation', Number(e.target.value) || 0);
    $('duplicate-item').onclick = duplicateSelected;
    $('delete-item').onclick = deleteSelected;
    for (const [inputId, kind] of [['figure-input','figure'],['prop-input','prop'],['texture-input','image'],['map-input','map']]) {
      $(inputId).addEventListener('change', async e => { const file = e.target.files?.[0]; e.target.value = ''; await importFile(file, kind); });
    }
    installFigureHandles();
    const viewport = $('viewport');
    viewport.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; $('drop-target').hidden = false; } });
    viewport.addEventListener('drop', async e => {
      e.preventDefault(); $('drop-target').hidden = true;
      if (state.active?.config.perspective === 'package') return;
      const encoded = e.dataTransfer.getData('application/x-hollowtable-asset');
      if (encoded) return; // Internal drags are previewed and committed by assetDrag.js.
      const files = [...(e.dataTransfer.files || [])];
      const file = files.find(item => /\.(glb|fbx)$/i.test(item.name)) || files[0]; if (!file) return;
      const image = /\.(png|jpe?g|webp)$/i.test(file.name);
      const kind = image ? 'image' : state.activeCategory === 'maps' ? 'map' : state.activeCategory === 'props' ? 'prop' : 'figure';
      await importFile(file, kind, true, currentPlacement(e.clientX,e.clientY), files);
    });
    viewport.addEventListener('dragleave', e => { if (!viewport.contains(e.relatedTarget)) $('drop-target').hidden = true; });
    window.addEventListener('dragend', () => { $('drop-target').hidden = true; });
    installTableTools();
    window.addEventListener('keydown', e => {
      if (e.defaultPrevented || state.clipMenu || state.textModal || state.gridModal || state.sceneMenu || state.extensionMenu) return;
      if (state.extensionModal || state.networkModal || state.networkBlocked || state.networkLoading) return;
      if (!$('base-editor-backdrop').hidden) return;
      if (!$('asset-add-backdrop').hidden) { if (e.key === 'Escape') { e.preventDefault(); closeAdd(); } return; }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyZ' || e.key.toLowerCase() === 'z')) {
        if (state.active?.config.perspective === 'package' || !$('library-backdrop').hidden || !$('help-backdrop').hidden) return;
        e.preventDefault();
        if (!e.repeat) undoTable();
        return;
      }
      if (state.view.handleKey(e, true)) { e.preventDefault(); return; }
      if (e.key === 'Escape') {
        if (!($('library-backdrop').hidden && $('help-backdrop').hidden && $('camera-panel').hidden && $('object-popover').hidden)) { showLibrary(false); showHelp(false); setPopover(false); showCameraPanel(false); return; }
        if (state.view.cameraInfo().mode !== 'free') { e.preventDefault(); returnToTable(); return; }
        if (document.pointerLockElement === $('render-canvas')) { document.exitPointerLock(); return; }
        showLibrary(false); showHelp(false); setPopover(false); showCameraPanel(false); state.view.select(null);
        if (['measure', 'marker'].includes(state.toolMode)) setTool('select');
      }
      if (state.view.isGame && state.view.cameraMode !== 'free') {
        if (e.code === 'KeyF') returnToTable();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyZ' && $('library-backdrop').hidden && $('help-backdrop').hidden && $('camera-panel').hidden && $('object-popover').hidden) { e.preventDefault(); rotateSelected(-15); }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyC' && $('library-backdrop').hidden && $('help-backdrop').hidden && $('camera-panel').hidden && $('object-popover').hidden) { e.preventDefault(); rotateSelected(15); }
      if (!$('library-backdrop').hidden || !$('help-backdrop').hidden || !$('object-popover').hidden || !$('camera-panel').hidden) return;
      if ((e.code === 'KeyF') && !e.ctrlKey && !e.altKey && !e.metaKey && state.view.cameraInfo().mode === 'follow') { e.preventDefault(); returnToTable(); return; }
      if (e.key === 'Delete') deleteSelected();
      if (e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
      if (e.key.toLowerCase() === 'v') setTool('select');
      if (e.key.toLowerCase() === 'r') setTool('measure');
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyM') setTool('marker');
      if (e.key.toLowerCase() === 'h') setTool('pan');
    });
    window.addEventListener('keyup', e => { if (state.view.handleKey(e, false)) e.preventDefault(); });
    window.addEventListener('blur', () => state.view.clearMovement(true));
  }
  events();
}
