import { $ } from './dom.js';
import { palette } from '../core/table.js';
import { createDisclosure } from './disclosure.js';

export function installRoster(connection) {
  const panel = $('roster-panel'), form = $('profile-form'), name = $('profile-name');
  const colors = $('profile-colors'), root = $('roster');
  let chosen, self, previous, online;
  function choose(color) {
    chosen = color;
    for (const button of colors.children) button.setAttribute('aria-pressed', String(button.value === color));
  }
  for (const [label, value] of Object.entries(palette)) {
    const button = document.createElement('button');
    button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
    button.style.setProperty?.('--swatch', value);
    button.value = value;
    button.onclick = () => choose(value);
    colors.append(button);
  }
  function reset() {
    if (!self) return;
    name.value = self.name;
    name.setCustomValidity?.('');
    colors.hidden = self.role === 'gm';
    choose(self.color);
  }
  const menu = createDisclosure({ root, trigger: $('roster-toggle'), panel, id: 'roster', onOpen: reset });
  name.addEventListener('keydown', e => { if (e.key !== 'Escape') e.stopPropagation(); });
  name.oninput = () => name.setCustomValidity('');
  form.onsubmit = e => {
    e.preventDefault();
    if (!name.value.trim()) { name.setCustomValidity('Введи ник'); name.reportValidity(); return; }
    connection()?.sendTable({ type: 'profile', name: name.value.trim(), color: chosen });
  };
  function update(room) {
    if (previous === room?.members && online === room?.connected) return self;
    previous = room?.members; online = room?.connected;
    const members = online ? previous : [];
    const next = members.find(m => m.id === room.session.playerId);
    root.hidden = !room;
    if (!room) menu.close();
    $('roster-count').textContent = online ? String(members.length) : '—';
    $('roster-list').replaceChildren(...members.map(m => {
      const row = document.createElement('li'), text = document.createElement('span');
      text.textContent = m.name; row.append(text);
      row.style.setProperty('--member', m.color);
      if (m.role === 'gm' || m === next) {
        const tag = document.createElement('small');
        tag.textContent = [m.role === 'gm' && 'ГМ', m === next && 'Вы'].filter(Boolean).join(' · ');
        row.append(tag);
      }
      return row;
    }));
    if (!online) $('roster-list').textContent = 'Нет связи с комнатой';
    const changed = next?.id !== self?.id || next?.name !== self?.name || next?.color !== self?.color;
    self = next;
    form.hidden = !self;
    if (changed) reset();
    return self;
  }
  return { update, dispose: menu.dispose };
}
