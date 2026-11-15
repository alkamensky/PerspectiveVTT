import { RoomConnection, roomRequest } from './client.js';

export const SESSION_KEY = 'hollowtable-room-session-v1';
export const OWNER_SESSION_KEY = 'hollowtable-owner-room-v1';
export async function bootstrapRoom() {
  const url = new URL(window.location.href), id = url.searchParams.get('room');
  let saved; try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
  if (!id) {
    // A standalone room server exposes no local library. Its root is a join page.
    try {
      const response = await fetch('/api/rooms/status', { cache: 'no-store' });
      if (response.ok && (await response.json()).protocol === 1) {
        document.getElementById('room-join-backdrop').hidden = false;
        document.getElementById('room-join-form').hidden = true;
        document.getElementById('room-link-form').hidden = false;
        document.getElementById('room-link-form').onsubmit = event => {
          event.preventDefault();
          try { const target = new URL(document.getElementById('room-full-link').value.trim()); if (!['http:', 'https:'].includes(target.protocol) || !target.searchParams.get('room')) throw new Error('Вставь ссылку приглашения в комнату.'); window.location.href = target.href; }
          catch (e) { document.getElementById('room-join-status').textContent = e.message; }
        };
        return await new Promise(() => {});
      }
    } catch {}
    return null;
  }
  const base = url.origin;
  if (saved?.id === id && saved.base === base) {
    try { const snapshot = await roomRequest(base, `/api/rooms/${id}/session`, { token: saved.token }); const connection = new RoomConnection(saved, snapshot); connection.connect(); return connection; } catch { sessionStorage.removeItem(SESSION_KEY); }
  }
  const panel = document.getElementById('room-join-backdrop'); panel.hidden = false;
  const invite = new URLSearchParams(url.hash.slice(1)).get('invite') || '';
  document.getElementById('room-invite-key').value = invite;
  return new Promise(resolve => {
    document.getElementById('room-join-form').onsubmit = async event => {
      event.preventDefault(); const button = document.getElementById('room-join-submit'); button.disabled = true;
      try {
        const snapshot = await roomRequest(base, `/api/rooms/${id}/join`, { body: { inviteToken: document.getElementById('room-invite-key').value.trim(), name: document.getElementById('room-player-name').value.trim() } });
        const credentials = { base, id, token: snapshot.token };
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(credentials)); panel.hidden = true;
        const clean = new URL(window.location.href); clean.hash = ''; history.replaceState(null, '', clean);
        const connection = new RoomConnection(credentials, snapshot); connection.connect(); resolve(connection);
      } catch (e) { document.getElementById('room-join-status').textContent = e.message; }
      finally { button.disabled = false; }
    };
  });
}
