import { $ } from './dom.js';
import { createPlacement } from '../controllers/placement.js';

export const ASSET_MIME = 'application/x-hollowtable-asset';

export function bindAssetDrag(element, asset) {
  element.draggable = true;
  element.dataset.asset = JSON.stringify(asset);
}

export function installAssetDrag({ state, commands, persist, notify, activateAsset, showLibrary, refreshCameraBlock, setTool }) {
  const placement = createPlacement({ state, commands, persist, notify, activateAsset, setTool });
  let dragging = false, finishing = false, sequence = 0;
  const backdrop = $('library-backdrop');
  const status = $('placement-status');
  const visual = $('asset-drag-visual');
  function restore() {
    dragging = finishing = false;
    backdrop.classList.remove('is-dragging-to-table');
    status.hidden = true;
    visual.hidden = true;
    state.draggingAsset = false;
    state.dragAsset = null;
    refreshCameraBlock();
  }
  function cancel() { sequence++; placement.cancel(); restore(); }
  function tableAt(event) {
    return !!document.elementFromPoint(event.clientX, event.clientY)?.closest('#viewport');
  }
  function update(event) {
    if (!backdrop.hidden && !backdrop.classList.contains('is-dragging-to-table')) {
      const rect = backdrop.querySelector('.library-modal').getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) backdrop.classList.add('is-dragging-to-table');
    }
    const onTable = tableAt(event);
    visual.hidden = onTable;
    const point = onTable ? placement.move(event.clientX, event.clientY) : placement.move(NaN, NaN);
    status.hidden = !onTable;
    status.textContent = point ? 'Отпусти, чтобы разместить · Esc — отмена' : 'Наведи на поверхность поля';
    status.classList.toggle('is-invalid', !point);
    return { onTable, point };
  }

  document.addEventListener('dragstart', event => {
    const source = event.target.closest?.('[data-asset]');
    if (!source) return;
    const asset = JSON.parse(source.dataset.asset);
    if (!placement.start(asset)) { event.preventDefault(); return; }
    sequence++; dragging = true; state.draggingAsset = true; state.dragAsset = asset;
    refreshCameraBlock();
    event.dataTransfer.setData(ASSET_MIME, JSON.stringify(asset));
    event.dataTransfer.setData('text/plain', asset.name);
    event.dataTransfer.effectAllowed = 'copyMove';
    visual.replaceChildren();
    const thumbnail = source.querySelector('img');
    if (thumbnail) { const image = thumbnail.cloneNode(); image.draggable = false; visual.appendChild(image); }
    const label = document.createElement('span'); label.textContent = asset.name; visual.appendChild(label);
    visual.hidden = false;
    // The model itself becomes the drag visual on the board.
    const ghost = document.createElement('canvas'); ghost.width = ghost.height = 1;
    event.dataTransfer.setDragImage?.(ghost, 0, 0);
  });
  document.addEventListener('dragover', event => {
    if (!dragging) return;
    visual.style.left = `${event.clientX + 16}px`; visual.style.top = `${event.clientY + 16}px`;
  }, true);
  document.addEventListener('dragover', event => {
    if (!dragging || finishing) return;
    const { onTable, point } = update(event);
    if (onTable) { event.preventDefault(); event.dataTransfer.dropEffect = point ? 'copy' : 'none'; }
  });
  document.addEventListener('dragenter', event => {
    if (!dragging || finishing) return;
    const { onTable, point } = update(event);
    if (onTable) { event.preventDefault(); event.dataTransfer.dropEffect = point ? 'copy' : 'none'; }
  });
  document.addEventListener('drop', event => {
    if (!dragging || finishing) return;
    const { onTable, point } = update(event);
    if (!onTable) { cancel(); return; }
    event.preventDefault(); event.stopPropagation();
    if (!point) { cancel(); return; }
    finishing = true;
    const token = sequence;
    status.textContent = 'Размещение…';
    placement.finish(event.clientX, event.clientY).then(placed => { if (token === sequence && placed) showLibrary(false); })
      .catch(error => { if (token === sequence) { placement.cancel(); notify('Не удалось разместить: ' + error.message, true); } })
      .finally(() => { if (token === sequence) restore(); });
  }, true);
  document.addEventListener('dragend', () => { if (!finishing) cancel(); });
  document.addEventListener('dragleave', event => { if (dragging && !finishing && !event.relatedTarget) { placement.move(NaN, NaN); status.hidden = true; visual.hidden = true; } });
  document.addEventListener('keydown', event => { if (dragging && event.key === 'Escape') { event.preventDefault(); cancel(); } }, true);
  window.addEventListener('blur', () => { if (dragging && !finishing) cancel(); });
}
