import { $ } from './dom.js';
import { dragRotation, dragScale } from '../core/detents.js';

export function installSelectionHandles({ state, commands, selectedRecord, renderSelection, changeSelectedScale, persist, refreshCameraBlock }) {
  let drag = null, textId = null;
  const finish = event => {
    if (!drag || event.pointerId !== undefined && event.pointerId !== drag.pointer) return;
    const previous = drag; drag = null; state.handleReadout = null;
    previous.button.classList.remove('is-dragging','is-detented');
    if (previous.button.hasPointerCapture?.(previous.pointer)) previous.button.releasePointerCapture(previous.pointer);
    if (previous.changed) { const fig = commands.figure(previous.id); if (fig) state.view.updateItem(commands.snapFigure(fig.id)); persist(); }
    renderSelection();
  };
  for (const [id, type, direction] of [['handle-turn','rotate',1],['handle-scale-left','scale',-1],['handle-scale-right','scale',1]]) {
    const button = $(id);
    button.onpointerdown = event => {
      const fig = selectedRecord(); if (event.button !== 0 || !fig) return;
      event.preventDefault(); event.stopPropagation();
      drag = { id: fig.id, pointer: event.pointerId, button, x: event.clientX, y: event.clientY, rotation: fig.rotation || 0, scale: fig.scale || 1, changed: false };
      state.handleReadout = type === 'rotate' ? `${Math.round(fig.rotation || 0)}°` : `${Math.round(fig.scale * 100)}%`;
      button.setPointerCapture(event.pointerId); button.classList.add('is-dragging');
    };
    button.onpointermove = event => {
      if (!drag || drag.button !== button || drag.pointer !== event.pointerId || drag.id !== selectedRecord()?.id) return;
      const dx = event.clientX - drag.x;
      if (Math.hypot(dx,event.clientY-drag.y) < 2 && !drag.changed) return;
      event.preventDefault(); drag.changed = true;
      if (type === 'rotate') {
        const value = dragRotation(drag.rotation, dx);
        state.view.updateItem(commands.updateFigure(drag.id, {rotation: Math.round(value * 10000) / 10000}));
        state.handleReadout = `${Number(value.toFixed(1))}°`;
        button.classList.toggle('is-detented', Math.abs(value / 15 - Math.round(value / 15)) < .00001);
      } else {
        const value = dragScale(drag.scale, dx * direction);
        changeSelectedScale(value, true); state.handleReadout = `${Number((value * 100).toFixed(1))}%`;
        const step = value < 1 ? .1 : .25;
        button.classList.toggle('is-detented', Math.abs(value / step - Math.round(value / step)) < .00001);
      }
    };
    button.onpointerup = finish; button.onpointercancel = finish; button.onlostpointercapture = finish;
    button.onkeydown = event => {
      const fig = selectedRecord(); if (!fig || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault(); const sign = ['ArrowRight','ArrowUp'].includes(event.key) ? 1 : -1;
      if (type === 'rotate') state.view.updateItem(commands.updateFigure(fig.id, {rotation: ((fig.rotation + sign * (event.shiftKey ? 15 : 1)) % 360 + 360) % 360}));
      else changeSelectedScale(fig.scale + sign * .01);
      renderSelection(); persist();
    };
  }
  window.addEventListener('blur', () => finish({}));
  $('handle-visible').onclick = () => {const fig=selectedRecord(); if (!fig || state.role === 'player') return; state.view.updateItem(commands.updateFigure(fig.id,{visible:fig.visible===false}));renderSelection();persist();};
  $('handle-lock').onclick = () => {const fig=selectedRecord(); if (!fig || state.role === 'player') return;state.view.updateItem(commands.updateFigure(fig.id,{locked:!fig.locked}));renderSelection();persist();};
  function closeText() {state.textModal=false;textId=null;$('token-text-editor').hidden=true;refreshCameraBlock();}
  $('handle-text').onclick=()=>{const fig=selectedRecord();if(!fig)return;textId=fig.id;state.textModal=true;$('token-text-editor').hidden=false;$('token-text-input').value=fig.label||'';refreshCameraBlock();$('token-text-input').focus();};
  $('token-text-close').onclick=closeText;
  $('token-text-form').onsubmit=event=>{event.preventDefault();const fig=commands.figure(textId);if(fig){state.view.updateItem(commands.updateFigure(fig.id,{label:$('token-text-input').value.trim().slice(0,200)}));persist();}closeText();};
  $('token-text-clear').onclick=()=>{$('token-text-input').value='';};
  document.addEventListener('keydown',event=>{if(state.textModal&&event.key==='Escape'){event.preventDefault();event.stopPropagation();closeText();}},true);
}
