import { randomUUID } from 'node:crypto';
import { gmColor, playerColors } from '../src/core/table.js';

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

export function createTableChannel({ send, serialize, persist, presence }) {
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
      let marks, packet;
      if (type === 'erase') {
        const mark = room.marks.find(m => m.sceneId === sceneId && m.id === data.id);
        if (!mark || (mark.from !== from && member.role !== 'gm')) throw new Error('Стереть отметку может автор или ГМ.');
        marks = room.marks.filter(m => m !== mark);
        packet = { type, sceneId, id: mark.id };
      } else {
        const { kind, points } = data;
        const count = { pen: null, arrow: 2, cell: 1 };
        if (typeof kind !== 'string' || !Object.hasOwn(count, kind) || !Array.isArray(points) ||
            !points.length || points.length > 1024 || (count[kind] && points.length !== count[kind])) throw new Error('Некорректная отметка.');
        if (room.marks.length >= 1000 || room.marks.reduce((n, m) => n + m.points.length, points.length) > 32000) {
          throw new Error('Слишком много отметок. Сотри часть ластиком.');
        }
        const mark = { id: randomUUID(), from, sceneId, name: member.name, color: memberColor(room, member), kind, points: points.map(point) };
        marks = [...room.marks, mark];
        packet = { type, sceneId, mark };
      }
      await persist({ ...room, marks });
      room.marks = marks;
      publish(room, packet);
    });
  }
  return { receive, reconcile };
}
