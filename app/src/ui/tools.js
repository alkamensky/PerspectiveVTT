import { $ } from './dom.js';
import { gridCellSize } from '../grids.js';

export function createTools({ state }) {
  let measureStart = null;
  let measureDragging = false;
  function setTool(name) {
    state.toolMode = name;
    document.querySelectorAll('[data-tool]').forEach(b => { b.classList.toggle('active', b.dataset.tool === name); b.setAttribute('aria-pressed', String(b.dataset.tool === name)); });
    state.view.setInteractionMode(name);
    $('ruler-overlay').hidden = name !== 'measure';
    if (name !== 'measure') { measureStart = null; measureDragging = false; $('ruler-readout').hidden = true; }
  }

  function updateRuler(start, end) {
    if (!start || !end) return;
    const rect = $('viewport').getBoundingClientRect();
    $('ruler-svg').setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    $('ruler-line').setAttribute('x1', start.screenX); $('ruler-line').setAttribute('y1', start.screenY);
    $('ruler-line').setAttribute('x2', end.screenX); $('ruler-line').setAttribute('y2', end.screenY);
    $('ruler-start').setAttribute('cx', start.screenX); $('ruler-start').setAttribute('cy', start.screenY);
    $('ruler-end').setAttribute('cx', end.screenX); $('ruler-end').setAttribute('cy', end.screenY);
    const label = $('ruler-readout');
    if (start.world && end.world) {
      const distance = Math.hypot(end.world.x - start.world.x, end.world.z - start.world.z) / gridCellSize(state.active.config);
      label.textContent = `≈ ${distance.toFixed(1)} клетки (по плоскости)`;
    } else { label.textContent = 'Вне игрового поля'; }
    label.hidden = false; label.style.left = Math.min(rect.width-160, Math.max(8, (start.screenX + end.screenX)/2 + 13)) + 'px'; label.style.top = Math.max(8,(start.screenY+end.screenY)/2-36)+'px';
  }

  function rulerPoint(e) { const r = $('viewport').getBoundingClientRect(); return { screenX:e.clientX-r.left, screenY:e.clientY-r.top, world:state.view.pointFromClient(e.clientX,e.clientY) }; }

  function installRuler() {
    const measure = $('ruler-overlay');
    measure.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); measureStart = rulerPoint(e); measureDragging = true; measure.setPointerCapture(e.pointerId); updateRuler(measureStart,measureStart); });
    measure.addEventListener('pointermove', e => { if (measureDragging && measureStart) updateRuler(measureStart,rulerPoint(e)); });
    measure.addEventListener('pointerup', e => { if (!measureDragging) return; measureDragging = false; updateRuler(measureStart,rulerPoint(e)); if (measure.hasPointerCapture(e.pointerId)) measure.releasePointerCapture(e.pointerId); });
  }
  return { setTool, updateRuler, rulerPoint, installRuler };
}
