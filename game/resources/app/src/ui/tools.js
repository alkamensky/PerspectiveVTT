import { $ } from './dom.js';
import { gmColor, playerColors } from '../core/table.js';
import { createInk, createOutlines } from '../view/tableInk.js';
import { installRoster } from './roster.js';

export function createTools({ state, connection, notify }) {
  const surface = $('render-canvas'), author = $('mark-author');
  const modes = { measure: 'measure', marker: 'pen' };
  const localMarks = new Map();
  let ink, outlines, roster, drag, signal, hover, lastTable, lastScene, lastMembers, lastSelection;
  let lastSent = 0, pending = false, dirty = true, lastRevision, lastMatrix, lastSize;
  const mode = () => modes[state.toolMode];
  const cleanups = [];

  function sendSignal() {
    const room = connection();
    if (room?.connected) room.sendTable({ type: 'signal', sceneId: lastScene, kind: null, ...signal });
    lastSent = performance.now(); pending = false;
  }
  function indicate(value) {
    if (!value && !signal) return;
    const immediate = !signal || !value;
    dirty = true; signal = value; pending = true;
    if (immediate) sendSignal();
  }
  function cancel() {
    const id = drag?.id;
    drag = null; hover = null; dirty = true; author.hidden = true;
    indicate(null);
    if (id != null && surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  function setTool(name) {
    cancel();
    state.toolMode = name;
    document.querySelectorAll('[data-tool]').forEach(b => {
      b.classList.toggle('active', b.dataset.tool === name);
      b.setAttribute('aria-pressed', String(b.dataset.tool === name));
    });
    state.view.setInteractionMode(name);
    $('measure-modes').hidden = name !== 'measure';
    $('marker-modes').hidden = name !== 'marker';
    $('table-modes').hidden = !mode();
    surface.style.cursor = mode() ? 'crosshair' : '';
    for (const b of document.querySelectorAll('[data-ink]')) b.setAttribute('aria-pressed', String(b.dataset.ink === mode()));
    if (mode() && state.view.selectedId) state.view.select(null);
  }

  function world(e) {
    const p = state.view.pointFromClient(e.clientX, e.clientY);
    return p && { x: p.x, y: p.y, z: p.z };
  }
  function sample(e) {
    if (!mode() || state.view.camera.inputBlocked || state.view.pointerLocked) return;
    if (drag && drag.id !== e.pointerId) return;
    if (mode() === 'pointer') {
      const end = world(e);
      indicate(end && { kind: 'pointer', end });
      return;
    }
    if (!drag) return;
    const end = world(e);
    if (!end) return;
    const { points, kind } = drag;
    if (state.toolMode === 'measure') {
      indicate({ kind, start: points[0], end });
    } else if (kind === 'pen') {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 2) return;
      if (points.length === 1024) drag.points = points.filter((_, i) => !(i % 2));
      drag.points.push(end); drag.x = e.clientX; drag.y = e.clientY;
    } else if (kind === 'arrow') points[1] = end;
    else points[0] = end;
    dirty = true;
  }
  function submit(action) {
    const room = connection(), sceneId = state.active.id;
    if (room) {
      if (!room.sendTable({ ...action, sceneId })) notify('Нет связи с комнатой', true);
      return;
    }
    const marks = localMarks.get(sceneId) || [];
    if (action.type === 'erase') localMarks.set(sceneId, marks.filter(m => m.id !== action.id));
    else {
      marks.push({ ...action, id: crypto.randomUUID(), name: 'ГМ', color: gmColor });
      localMarks.set(sceneId, marks);
    }
    dirty = true;
  }
  function down(e) {
    if (!mode() || e.button !== 0 || drag || state.view.camera.inputBlocked || state.view.pointerLocked || mode() === 'pointer') return;
    e.preventDefault();
    if (mode() === 'erase') {
      const mark = ink.hit(e.clientX, e.clientY);
      if (mark) submit({ type: 'erase', id: mark.id });
      return;
    }
    const start = world(e);
    if (!start) return;
    surface.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, kind: mode(), points: [start], x: e.clientX, y: e.clientY };
    sample(e);
  }
  function up(e) {
    if (e.pointerId !== drag?.id || e.button !== 0) return;
    sample(e);
    const { kind, points } = drag;
    if (state.toolMode === 'marker' && (kind !== 'arrow' || points[0].x !== points[1].x || points[0].z !== points[1].z)) {
      submit({ type: 'mark', kind, points });
    }
    cancel();
  }
  function showAuthor() {
    const mark = hover && !drag && ink.hit(hover.x, hover.y);
    author.hidden = !mark;
    if (mark) {
      author.style.setProperty('--author', mark.color);
      author.textContent = 'Автор · ' + mark.name;
    }
  }

  function frame() {
    const view = state.view, sceneId = state.active?.id;
    if (!roster || !sceneId) return;
    const room = connection(), self = roster.update(room);
    const tint = self?.color || (state.role === 'gm' ? gmColor : playerColors[0]);
    const table = room?.table?.sceneId === sceneId ? room.table : null;
    const members = room?.members;
    if (lastScene !== sceneId || lastTable !== table) {
      cancel(); lastTable = table; lastScene = sceneId; lastSelection = undefined;
    }
    if (lastMembers !== members) {
      $('app').style.setProperty('--ink', tint);
      lastMembers = members; dirty = true;
    }
    if ((view.camera.inputBlocked || view.pointerLocked) && (drag || signal)) cancel();
    const now = performance.now();
    if (signal && now - lastSent >= (pending ? 55 : 1000)) sendSignal();
    if (table) {
      for (const [id, remote] of table.signals) if (remote.expires <= now) { table.signals.delete(id); dirty = true; }
      if (lastRevision !== table.revision) { lastRevision = table.revision; dirty = true; }
    }

    const record = view.entries.get(view.selectedId)?.record;
    const selected = record && record.kind !== 'map-tile' ? record.id : null;
    const publicId = record?.visible === false ? null : selected;
    if (publicId !== lastSelection && table && room.connected && (!publicId ||
        room.canonical.scenes.find(s => s.id === sceneId)?.figures.some(f => f.id === publicId && f.visible !== false))) {
      room.sendTable({ type: 'selection', id: publicId, sceneId });
      lastSelection = publicId;
    }
    const selections = new Map();
    for (const [id, item] of table?.selections || []) {
      if (id === self?.id && item !== selected) continue;
      const member = members.find(m => m.id === id);
      if (member) selections.set(item, member.color);
    }
    if (selected && table?.selections.get(self?.id) !== selected) selections.set(selected, tint);
    outlines.update(selections);
    if (view.config.perspective === 'package') return;
    const matrix = view.scene.getTransformMatrix().updateFlag;
    const size = view.canvas.clientWidth + '/' + view.canvas.clientHeight;
    if (!dirty && lastMatrix === matrix && lastSize === size) return;
    lastMatrix = matrix; lastSize = size; dirty = false;
    const marks = (room ? table?.marks : localMarks.get(sceneId)) || [];
    ink.draw(marks, state.toolMode === 'marker' && drag ? { kind: drag.kind, points: drag.points } : null,
      signal, table, members, tint);
    showAuthor();
  }
  function install() {
    ink = createInk(state.view, $('table-ink'));
    outlines = createOutlines(state.view);
    roster = installRoster(connection);
    function listen(target, type, fn) {
      target.addEventListener(type, fn);
      cleanups.push(() => target.removeEventListener(type, fn));
    }
    document.querySelectorAll('[data-ink]').forEach(button => {
      button.onclick = () => { modes[state.toolMode] = button.dataset.ink; setTool(state.toolMode); };
    });
    listen(surface, 'pointerdown', down);
    listen(surface, 'pointermove', e => {
      if (drag && !(e.buttons & 1)) cancel();
      sample(e);
      hover = { x: e.clientX, y: e.clientY };
      showAuthor();
    });
    listen(surface, 'pointerup', up);
    listen(surface, 'pointerleave', () => {
      if (!drag) indicate(null);
      hover = null; author.hidden = true;
    });
    listen(surface, 'pointercancel', cancel);
    listen(surface, 'lostpointercapture', () => { if (drag) cancel(); });
    listen(window, 'blur', cancel);
    listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  }
  function dispose() {
    cancel();
    for (const cleanup of cleanups) cleanup();
    roster?.dispose(); outlines?.dispose();
  }
  return { setTool, install, frame, dispose };
}
