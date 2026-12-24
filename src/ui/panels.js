import { $ } from './dom.js';

export function createPanels({ state, showCameraPanel }) {

  function refreshCameraBlock() {
    if (!state.view) return;
    state.view.setInputBlocked(!!state.clipMenu || !!state.textModal || !!state.gridModal || !!state.networkBlocked || !!state.networkLoading || !!state.networkModal || !!state.extensionModal || !!state.sceneMenu || !!state.extensionMenu || !!state.draggingAsset || !$('base-editor-backdrop').hidden || !$('library-backdrop').hidden || !$('asset-add-backdrop').hidden || !$('help-backdrop').hidden || !$('object-popover').hidden || !$('camera-panel').hidden);
  }

  function showHelp(open) { $('help-backdrop').hidden = !open; if (open) showCameraPanel(false); refreshCameraBlock(); }
  return { refreshCameraBlock, showHelp };
}
