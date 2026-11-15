import { $ } from './dom.js';
import { gridCellSize, gridMetrics } from '../grids.js';

export function createGridEditor({ state, commands, persist, notify, refreshCameraBlock, renderSceneLabels, closeOtherPanels }) {
  let original = null;
  function preview() {
    if (!original) return;
    const cellSize = Math.max(.05, Math.min(20, Number($('grid-size').value) || 1));
    const grid = $('grid-geometry').value;
    const { width, depth } = gridMetrics(original);
    state.view.setGridSettings({ grid, cellSize, gridOffsetX: Math.max(-10000, Math.min(10000, Number($('grid-offset-x').value) || 0)),
      gridOffsetZ: Math.max(-10000, Math.min(10000, Number($('grid-offset-z').value) || 0)), mapWidth: width, mapHeight: depth });
    const count = Math.ceil(width / cellSize) * Math.ceil(depth / (cellSize * (grid === 'hex' ? Math.sqrt(3) / 2 : 1)));
    $('grid-count').textContent = `≈ ${count.toLocaleString('ru-RU')} ячеек на основной карте`;
    $('grid-size-slider').value = Math.min(4, cellSize);
  }
  function close(save = false) {
    if (!original) return;
    if (save) {
      const { grid, cellSize, gridOffsetX, gridOffsetZ, mapWidth, mapHeight } = state.view.config;
      commands.updateConfig({ grid, cellSize, gridOffsetX, gridOffsetZ, mapWidth, mapHeight }); persist(); renderSceneLabels();
    } else { state.view.config = { ...original }; state.view.setGridSettings({}); }
    original = null; state.gridModal = false; state.gridBaseConfig = null; $('grid-panel').hidden = true; refreshCameraBlock(); $('grid-settings').focus();
  }
  function open() {
    if (!state.view.is2d || state.uiBusy || state.role === 'player') return;
    if (original) { close(); return; }
    closeOtherPanels(); original = { ...state.view.config }; state.gridBaseConfig = original;
    $('grid-geometry').value = original.grid; $('grid-size').value = gridCellSize(original);
    $('grid-offset-x').value = original.gridOffsetX || 0; $('grid-offset-z').value = original.gridOffsetZ || 0;
    state.gridModal = true; $('grid-panel').hidden = false; preview(); refreshCameraBlock(); $('grid-size').focus();
  }
  function install() {
    $('grid-settings').onclick = open; $('close-grid-settings').onclick = () => close();
    $('grid-settings-form').oninput = preview;
    $('grid-size-slider').oninput = () => { $('grid-size').value = $('grid-size-slider').value; preview(); };
    $('grid-settings-form').onsubmit = event => { event.preventDefault(); try { close(true); } catch (error) { notify(error.message, true); } };
    document.addEventListener('pointerdown', event => { if (original && !$('grid-panel').contains(event.target) && !$('grid-settings').contains(event.target)) close(); }, true);
    document.addEventListener('keydown', event => { if (original && event.key === 'Escape') { event.preventDefault(); close(); } });
  }
  return { install, close };
}
