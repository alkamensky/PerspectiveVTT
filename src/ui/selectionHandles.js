import { $ } from './dom.js';
import { createDisclosure } from './disclosure.js';
import { dragRotation, dragScale, ROTATION_INTERVAL } from '../core/detents.js';

export function createClipMenu({ state, selectedRecord, notify, refreshCameraBlock }) {
  const trigger = $('handle-animation'), list = $('figure-clips');
  let owner = null, names = [];
  const menu = createDisclosure({
    id: 'clips', root: $('clip-picker'), trigger, panel: list,
    onOpen: () => list.children[0]?.focus?.({ preventScroll: true }),
    onChange: open => { state.clipMenu = open; refreshCameraBlock(); },
  });
  function close() { if (!list.hidden) menu.close(); }
  function play(id, index) {
    menu.close(true);
    if (id !== selectedRecord()?.id || !state.view.playAnimation(id, index)) notify('Анимация недоступна.', true);
  }
  function update(fig) {
    const clips = fig && !state.view.is2d ? state.view.animationNames(fig.id) : [];
    if (owner === fig?.id && names.length === clips.length && names.every((name, i) => name === clips[i])) return;
    close();
    owner = fig?.id;
    names = clips;
    trigger.hidden = !clips.length;
    list.replaceChildren();
    const labels = clips.map((name, i) => {
      // Babylon prefixes cloned animation groups with the instance ID.
      const label = name.startsWith(fig.id + ':') ? name.slice(fig.id.length + 1) : name;
      return label.trim() || 'Анимация ' + (i + 1);
    });
    trigger.title = labels.length === 1 ? 'Запустить «' + labels[0] + '»' : 'Анимации';
    trigger.setAttribute('aria-label', trigger.title);
    const seen = new Map();
    labels.forEach((label, index) => {
      const button = document.createElement('button');
      const n = (seen.get(label) || 0) + 1;
      seen.set(label, n);
      button.textContent = button.title = n === 1 ? label : label + ' (' + n + ')';
      button.onclick = () => play(fig.id, index);
      list.append(button);
    });
  }
  trigger.onclick = () => {
    update(selectedRecord());
    if (!names.length) return;
    if (names.length === 1) play(owner, 0);
    else menu.toggle();
  };
  return { update, close, dispose: menu.dispose };
}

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
      state.handleReadout = type === 'rotate' ? `${dragRotation(drag.rotation, 0)}°` : `${Math.round(fig.scale * 100)}%`;
      button.setPointerCapture(event.pointerId); button.classList.add('is-dragging');
    };
    button.onpointermove = event => {
      if (!drag || drag.button !== button || drag.pointer !== event.pointerId || drag.id !== selectedRecord()?.id) return;
      const dx = event.clientX - drag.x;
      if (Math.hypot(dx,event.clientY-drag.y) < 2 && !drag.changed) return;
      event.preventDefault(); drag.changed = true;
      if (type === 'rotate') {
        const value = dragRotation(drag.rotation, dx);
        if (value !== selectedRecord().rotation) state.view.updateItem(commands.updateFigure(drag.id, { rotation: value }));
        state.handleReadout = `${value}°`;
        button.classList.toggle('is-detented', value % ROTATION_INTERVAL === 0);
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
      if (type === 'rotate') state.view.updateItem(commands.updateFigure(fig.id, {rotation: ((Math.round(fig.rotation || 0) + sign * (event.shiftKey ? 15 : 1)) % 360 + 360) % 360}));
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
