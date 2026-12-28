import { $ } from './dom.js';
import { createClipMenu, installSelectionHandles } from './selectionHandles.js';
import { overlayPositions } from '../overlayMath.js';
import { normalizeBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { tileDimensions, tileBounds, mainMapBounds } from '../core/mapTiles.js';
import { updateFollowButton } from './camera.js';

export function createSelectionUI({
  state,
  commands,
  notify,
  persist,
  renderCameraControls,
  refreshCameraBlock,
  showCameraPanel,
  openBaseEditor,
}) {
  const HANDLE_IDS = { turn:'handle-turn', left:'handle-scale-left', right:'handle-scale-right', actions:'figure-actions', scaleLabel:'handle-scale-label' };
  const clips = createClipMenu({ state, selectedRecord, notify, refreshCameraBlock });
  function selectedRecord() { return state.active?.figures.find(f => f.id === state.view?.selectedId) || null; }
  function refreshClips() { clips.update(selectedRecord()); }

  function renderSelection() {
    const fig = selectedRecord();
    const app = document.getElementById?.('app'); if (app) app.dataset.selectionKind = fig?.kind || '';
    clips.update(fig);
    if (state.view?.isGame || ($('camera-panel') && !$('camera-panel').hidden)) renderCameraControls();
    else if (state.view) updateFollowButton(state, fig);
    if (!fig) { $('selection-controls').hidden = true; setPopover(false); return; }
    $('selected-name').textContent = fig.name;
    $('object-name').value = fig.name;
    $('object-scale').value = fig.scale;
    if (fig.kind === 'map-tile') {
      const dimensions = tileDimensions(fig);
      $('object-map-width').value = Number(dimensions.width.toFixed(3)); $('object-map-height').value = Number(dimensions.height.toFixed(3));
      $('object-map-x').value = Number(fig.position.x.toFixed(3)); $('object-map-z').value = Number(fig.position.z.toFixed(3));
    }
    const size = normalizeModelSize(fig.modelSize);
    $('object-size-axis').value = size?.axis || 'height';
    $('object-model-size').value = size?.value || Number((state.view.entries.get(fig.id)?.bodySize?.height || 1.55).toFixed(2));
    $('object-rotation').value = Math.round((fig.rotation || 0) * 100) / 100;
    $('object-elevation').value = fig.elevation;
    $('object-base-enabled').checked = !!fig.base?.enabled;
  }

  function setPopover(open) {
    if (open && !selectedRecord()) { notify('Сначала выбери фигурку на поле.'); return; }
    const menu = $('object-popover');
    $('selected-edit').setAttribute('aria-expanded', String(open));
    menu.hidden = !open;
    if (open) {
      clips.close();
      showCameraPanel(false);
      renderSelection();
      $('figure-precision').open = !!state.view.is2d;
      const x = parseFloat($('figure-actions').style.left) || window.innerWidth / 2;
      const desired = x + (x < window.innerWidth / 2 ? 116 : -116 - menu.offsetWidth);
      menu.style.left = `clamp(8px, ${desired}px, 100vw - ${menu.offsetWidth + 8}px)`;
      $('close-properties').focus?.();
    }
    refreshCameraBlock();
  }

  function rotateSelected(degrees) {
    const fig = selectedRecord();
    if (!fig) { notify('Сначала выбери фигурку.', true); return; }
    if (state.view.rotateFigure(fig.id, degrees)) { state.view.updateItem(commands.snapFigure(fig.id)); renderSelection(); persist(); }
  }

  function changeSelectedScale(value, immediate = false) {
    const fig = selectedRecord();
    if (!fig) return;
    const next = Math.round(Math.min(20, Math.max(0.1, value)) * 10000) / 10000;
    if (next === fig.scale) return;
    state.view.updateItem(commands.updateFigure(fig.id, { scale: next }));
    $('handle-scale-label').textContent = `${Math.round(next * 100)}%`;
    if (!$('object-popover').hidden) $('object-scale').value = next;
    if (!immediate) { state.view.updateItem(commands.snapFigure(fig.id)); persist(); }
  }

  function drawSelectionControls(bounds) {
    const layer = $('selection-controls');
    if (!state.view || !bounds || !selectedRecord() || state.view.pointerLocked || !['select','maps'].includes(state.toolMode) || state.gridModal || state.textModal || !$('asset-add-backdrop').hidden || !$('base-editor-backdrop').hidden
        || !($('library-backdrop').hidden && $('help-backdrop').hidden && $('object-popover').hidden && $('camera-panel').hidden)) {
      clips.close();
      layer.hidden = true;
      return;
    }
    const rect = $('viewport').getBoundingClientRect();
    const obstruction = state.shelfOpen ? 150 : 60;
    const layout = overlayPositions(bounds, rect.width, rect.height, obstruction);
    if (!layout) { clips.close(); layer.hidden = true; return; }
    layer.hidden = false;
    for (const [key, id] of Object.entries(HANDLE_IDS)) {
      const element = $(id), point = layout[key];
      element.style.left = `${Math.round(point.x)}px`;
      element.style.top = `${Math.round(point.y)}px`;
    }
    if (!$('figure-clips').hidden) {
      const below = rect.height - obstruction - layout.actions.y - 32;
      const above = layout.actions.y - 96;
      $('figure-clips').classList.toggle('above', below < 160 && above > below);
      $('figure-clips').style.maxHeight = Math.max(48, below < 160 ? Math.max(below, above) : below) + 'px';
    }
    $('handle-scale-label').hidden = !state.handleReadout;
    $('handle-scale-label').textContent = state.handleReadout || '';
    $('handle-visible').classList.toggle('is-active', selectedRecord().visible === false);
    $('handle-visible').title = selectedRecord().visible === false ? 'Показать объект игрокам' : 'Скрыть объект от игроков';
    $('handle-visible').setAttribute('aria-pressed', String(selectedRecord().visible === false));
    $('handle-lock').classList.toggle('is-active', !!selectedRecord().locked);
    $('handle-lock').title = selectedRecord().locked ? 'Разблокировать движение' : 'Заблокировать движение';
    $('handle-lock').setAttribute('aria-pressed', String(!!selectedRecord().locked));
  }

  function installFigureHandles() {
    for (const axis of ['width', 'height']) $('object-map-' + axis).onchange = event => {
      const fig = selectedRecord(); if (fig?.kind !== 'map-tile') return;
      const value = Math.max(.1, Math.min(10000, Number(event.target.value) || 1));
      const ratio = value / tileDimensions(fig)[axis];
      const next = { width: fig.mapSize.width * ratio, height: fig.mapSize.height * ratio };
      if (next.width > 10000 || next.height > 10000 || next.width < .1 || next.height < .1) { renderSelection(); return; }
      updateSelected('mapSize', next);
    };
    for (const axis of ['x','z']) $('object-map-' + axis).onchange = event => {
      const fig = selectedRecord(); if (fig?.kind !== 'map-tile') return;
      updateSelected('position', { ...fig.position, [axis]: Math.max(-10000, Math.min(10000, Number(event.target.value) || 0)) });
    };
    document.querySelectorAll('[data-map-attach]').forEach(button => button.onclick = () => {
      const fig = selectedRecord(); if (fig?.kind !== 'map-tile') return;
      const own = tileBounds({ ...fig, position: { x: 0, z: 0 } }), base = mainMapBounds(state.active.config);
      const side = button.dataset.mapAttach;
      updateSelected('position', { x: side === 'left' ? base.minX - own.maxX : side === 'right' ? base.maxX - own.minX : 0,
        y: 0, z: side === 'up' ? base.maxZ - own.minZ : side === 'down' ? base.minZ - own.maxZ : 0 });
    });
    for (const id of ['object-size-axis', 'object-model-size']) $(id).onchange = () => updateSelected('modelSize', normalizeModelSize({ axis: $('object-size-axis').value, value: $('object-model-size').value }));
    $('object-base-enabled').onchange = event => updateSelected('base', { ...normalizeBase(selectedRecord()?.base), enabled: event.target.checked });
    $('object-base-editor').onclick = () => {
      const figure = selectedRecord(); if (!figure) return;
      openBaseEditor(figure.base, base => {
        const record = commands.updateFigure(figure.id, { base });
        if (record) { state.view.updateItem(commands.snapFigure(record.id)); renderSelection(); persist(); }
      }, figure);
    };
    installSelectionHandles({state,commands,selectedRecord,renderSelection,changeSelectedScale,persist,refreshCameraBlock});
  }

  function updateSelected(key, value) {
    const fig = selectedRecord(); if (!fig) return;
    state.view.updateItem(commands.updateFigure(fig.id, { [key]: value })); renderSelection();
    if (['base', 'rotation', 'scale'].includes(key)) state.view.updateItem(commands.snapFigure(fig.id));
    persist();
  }
  const labelNodes = new Map();
  function drawWorldLabels(items) {
    const layer = $('object-labels');
    const ids = new Set(items.map(item=>item.id));
    for (const [id,node] of labelNodes) if (!ids.has(id)) {node.remove();labelNodes.delete(id);}
    for (const item of items) {
      let node=labelNodes.get(item.id);
      if (!node) {node=document.createElement('span');node.className='object-label';layer.appendChild(node);labelNodes.set(item.id,node);}
      if (node.textContent!==item.text) node.textContent=item.text;
      const selected = item.id === state.view.selectedId && !$('selection-controls').hidden;
      const y = selected ? Math.max(item.y, (parseFloat($('figure-actions').style.top)||item.y)+26) : item.y;
      node.style.left=`${item.x}px`;node.style.top=`${y}px`;node.style.opacity=item.ghost?'.35':'1';
    }
  }
  return { dispose: clips.dispose, selectedRecord, refreshClips, renderSelection, setPopover, rotateSelected, changeSelectedScale, drawSelectionControls, drawWorldLabels, installFigureHandles, updateSelected };
}
