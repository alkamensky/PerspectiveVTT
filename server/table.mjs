import { randomUUID } from 'node:crypto';
import { gmColor, playerColors } from '../src/core/table.js';
import { conflict, emptyHistory, erasedItems, restoreMarks, undoFigure } from '../src/core/undo.js';
import { validateProject } from './roomPolicy.mjs';

export function memberColor(room, member) {
  if (member.role === 'gm') return gmColor;
  if (playerColors.includes(member.color)) return member.color;
  return playerColors[Math.max(0, room.members.indexOf(member) - 1) % playerColors.length];
}

function point(p) {
  if (!p || ![p.x, p.y, p.z].every(n => Number.isFinite(n) && Math.abs(n) <= 1e6)) throw new Error('Некорректная точка.');
  return { x: p.x, y: p.y, z: p.z };
}

const active = room => room.project.scenes.find(s => s.id === room.project.activeId);
const visible = (scene, id) => scene.figures.some(f => f.id === id && f.visible !== false && f.kind !== 'map-tile');

export function tableSnapshot(room) {
  const sceneId = room.project.activeId;
  return { sceneId, marks: room.marks.filter(m => m.sceneId === sceneId),
    selections: [...room.peers].filter(p => p.selection && p.ws.readyState === 1)
      .sort((a, b) => a.selectionOrder - b.selectionOrder)
      .map(p => [p.member.id, p.selection]) };
}

export function createTableChannel({ send, serialize, persist, presence, broadcast }) {
  function publish(room, message) {
    for (const other of room.peers) send(other, message);
  }

  function reconcile(room, switched) {
    for (const peer of room.peers) {
      if (peer.selection && (switched || !visible(active(room), peer.selection))) {
        peer.selection = null;
        if (!switched) publish(room, { type: 'selection', sceneId: room.project.activeId, from: peer.member.id, id: null });
      }
    }
    if (switched) publish(room, { type: 'table', ...tableSnapshot(room) });
  }

  function recordFigures(peer, next, data) {
    const { room, member } = peer;
    const scene = active(room);
    const target = next.scenes.find(s => s.id === scene.id);
    if (room.project.scenes.length !== next.scenes.length) room.history.prune(next.scenes);
    if (!target || scene.id !== next.activeId) return;
    const ids = new Set(data.operations.filter(op => op.sceneId === scene.id && op.scope.startsWith('figure'))
      .map(op => op.scope === 'figure.add' ? op.value.id : op.id));
    const step = Number.isSafeInteger(data.step) ? peer.historyId + '/' + data.step : data.id;
    for (const id of ids) {
      const index = scene.figures.findIndex(f => f.id === id);
      room.history.figure(member.id, scene.id, step, scene.figures[index], target.figures.find(f => f.id === id), index);
    }
  }

  function checkCapacity(marks) {
    if (marks.length > 1000 || marks.reduce((n, m) => n + m.points.length, 0) > 32000) {
      throw new Error('Слишком много отметок. Сотри часть ластиком.');
    }
  }

  // Called inside the same room queue as regular edits. Only the authenticated
  // actor's stack can be read. Never accept a client-supplied inverse.
  async function undo(peer, sceneId, through) {
    const { room, member } = peer;
    const scene = active(room);
    const entry = room.history.latest(member.id, sceneId);
    if (!entry) throw new Error(emptyHistory);
    function stale() {
      room.history.forget(member.id, entry);
      throw new Error(conflict);
    }
    if (entry.kind === 'figure') {
      const current = scene.figures.find(f => f.id === entry.id);
      if (member.role !== 'gm' && (current?.visible === false || current?.kind === 'map-tile')) stale();
      if ([...room.peers].some(other => other !== peer && other.avatarId === entry.id)) throw new Error('Аватар занят другим игроком.');
      const figures = undoFigure(entry, scene.figures);
      if (!figures) stale();
      const next = { ...room.project, scenes: room.project.scenes.map(s => s === scene ? { ...s, figures } : s) };
      // The old field values have already passed policy validation. Structural
      // restores must additionally respect current project limits and unique IDs.
      if (!entry.keys) validateProject(next);
      await persist({ ...room, project: next, revision: room.revision + 1 });
      room.project = next; room.revision++;
      room.history.forget(member.id, entry);
      reconcile(room, false);
      broadcast(room, through);
      return;
    }
    let marks, packet;
    if (entry.kind === 'mark') {
      if (!room.marks.some(m => m.id === entry.id && m.from === member.id && m.sceneId === sceneId)) stale();
      marks = room.marks.filter(m => m.id !== entry.id);
      packet = { type: 'erase', sceneId, id: entry.id };
    } else {
      const restored = restoreMarks(room.marks.filter(m => m.sceneId === sceneId), entry.items);
      marks = room.marks.filter(m => m.sceneId !== sceneId).concat(restored);
      checkCapacity(marks);
      packet = { type: 'restore', sceneId, items: entry.items };
    }
    await persist({ ...room, marks });
    room.marks = marks;
    room.history.forget(member.id, entry);
    publish(room, packet);
  }

  async function receive(peer, data) {
    const { room, member } = peer;
    const { type, sceneId } = data;
    const from = member.id;
    if (type === 'signal' || type === 'selection') {
      if (sceneId !== room.project.activeId) return;
      let packet;
      if (type === 'selection') {
        peer.selection = visible(active(room), data.id) ? data.id : null;
        // All viewers, including the selector, resolve conflicts in server order.
        room.selectionOrder = (room.selectionOrder || 0) + 1;
        peer.selectionOrder = room.selectionOrder;
        publish(room, { type, sceneId, from, id: peer.selection });
        return;
      } else {
        const { kind } = data;
        if (![null, 'pointer', 'measure', 'cells'].includes(kind)) throw new Error('Неизвестный указатель.');
        packet = { type, sceneId, from, kind };
        if (kind) packet.end = point(data.end);
        if (kind && kind !== 'pointer') packet.start = point(data.start);
      }
      for (const other of room.peers) {
        if (other !== peer && (!data.kind || other.ws.bufferedAmount < 65536)) send(other, packet);
      }
      return;
    }
    const through = room.motionSequence;
    await serialize(room, async () => {
      if (!room.peers.has(peer) || peer.ws.readyState !== 1) return;
      if (type === 'profile') {
        const name = typeof data.name === 'string' ? data.name.trim() : '';
        if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) throw new Error('Введи ник от 1 до 60 символов.');
        const color = member.role === 'gm' ? gmColor : data.color;
        if (!playerColors.includes(color) && member.role !== 'gm') throw new Error('Выбери цвет из палитры.');
        await persist({ ...room, members: room.members.map(m => m === member ? { ...m, name, color } : m) });
        Object.assign(member, { name, color });
        publish(room, { type: 'members', members: presence(room) });
        return;
      }
      if (sceneId !== room.project.activeId) throw new Error('Сцена сменилась.');
      if (type === 'undo') return undo(peer, sceneId, through);
      let marks, packet, action;
      if (type === 'erase') {
        const requested = data.ids ?? [data.id];
        if (!Array.isArray(requested) || !requested.length || requested.length > 1000) throw new Error('Некорректный список отметок.');
        const ids = new Set(requested);
        const items = erasedItems(room.marks.filter(m => m.sceneId === sceneId), ids);
        if (!items.length || items.some(({ mark }) => mark.from !== from && member.role !== 'gm')) throw new Error('Стереть отметку может автор или ГМ.');
        marks = room.marks.filter(m => m.sceneId !== sceneId || !ids.has(m.id));
        action = { kind: 'erase', sceneId, items };
        packet = { type, sceneId, ids: items.map(item => item.mark.id), id: items[0].mark.id };
      } else {
        const { kind, points } = data;
        const count = { pen: null, arrow: 2, cell: 1 };
        if (typeof kind !== 'string' || !Object.hasOwn(count, kind) || !Array.isArray(points) ||
            !points.length || points.length > 1024 || (count[kind] && points.length !== count[kind])) throw new Error('Некорректная отметка.');
        const mark = { id: randomUUID(), from, sceneId, name: member.name, color: memberColor(room, member), kind, points: points.map(point) };
        marks = [...room.marks, mark];
        checkCapacity(marks);
        action = { kind: 'mark', sceneId, id: mark.id };
        packet = { type, sceneId, mark };
      }
      await persist({ ...room, marks });
      room.marks = marks;
      room.history.push(from, action);
      publish(room, packet);
    });
  }
  return { receive, reconcile, recordFigures };
}
