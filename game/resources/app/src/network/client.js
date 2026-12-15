import { applyOperations, clone, diffProject, isPose } from './protocol.js';
import { RoomStorage } from './storage.js';

export async function roomRequest(base, path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const response = await fetch(base.replace(/\/$/, '') + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(30000) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`); return data;
}
export class RoomConnection {
  constructor(credentials, snapshot) {
    Object.assign(this, credentials); this.base = this.base.replace(/\/$/, '');
    this.canonical = clone(snapshot.project); this.observed = clone(snapshot.project); this.session = Object.freeze(snapshot.session);
    this.revision = snapshot.revision; this.members = snapshot.members || []; this.catalog = snapshot.assets || [];
    this.pending = []; this.inFlight = null; this.connected = false; this.closed = false; this.timer = null;
    this.storage = new RoomStorage(this); this.storage.update(this.catalog, this.canonical);
    this.listeners = new Set(); this.backoff = 500;
  }
  status(message) { this.message = message; for (const fn of this.listeners) fn(this); }
  connect() {
    if (this.closed) return;
    const url = new URL('/socket', this.base); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url); this.ws = ws; this.status('Подключение…');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', roomId: this.id, token: this.token, compact: true }));
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws || this.closed) return;
      const message = JSON.parse(data);
      if (message.type === 'snapshot') {
        this.motionEnabled = message.motion === true;
        this.state?.view?.models.clearMotion();
        this.connected = true; this.backoff = 500; this.canonical = clone(message.project); this.revision = message.revision;
        this.members = message.members; this.catalog = message.assets; this.storage.update(this.catalog, this.canonical);
        this.avatarId = null;
        this.apply(); this.status('В комнате'); if (this.inFlight) this.sendBatch(); else this.flush();
      } else if (message.type === 'sceneEvent') {
        this.state?.packages?.receive(message);
      } else if (message.type === 'members') {
        this.members = message.members; this.status('В комнате');
      } else if (message.type === 'avatarDenied') {
        if (this.avatarId === message.id) {
          this.state.view.returnToTable();
          this.onError?.('Аватар занят или недоступен. Выбери другого персонажа.');
        }
      } else if (message.type === 'motion') {
        if (this.state?.active?.id !== message.sceneId) return;
        const editing = op => op.id === message.id && isPose(op);
        if (!this.pending.some(editing) && !this.inFlight?.operations.some(editing)) this.state.view.models.previewMotion(message);
      } else if (message.type === 'patch') {
        if (message.revision < this.revision) return;
        for (const op of message.operations) {
          if (op.scope === 'figure' && (op.patch?.position || 'rotation' in (op.patch || {}) || op.patch?.locked || op.patch?.visible === false)) {
            this.state?.view?.models.confirmMotion(op.id, message.through);
          }
        }
        applyOperations(this.canonical, message.operations); this.revision = message.revision;
        const moved = message.operations.length && message.operations.every(isPose);
        this.members = message.members ?? this.members; this.catalog = message.assets ?? this.catalog;
        if (!moved) this.storage.update(this.catalog, this.canonical);
        this.apply(moved);
        if (!moved) this.status('В комнате');
      } else if (message.type === 'ack') {
        if (this.inFlight?.id === message.id) this.inFlight = null;
        clearTimeout(this.ackTimer); this.ackTimer = null; this.flush();
      } else if (message.type === 'error') {
        if (message.id === this.inFlight?.id) this.inFlight = null;
        this.onError?.(message.message); this.apply(); this.flush();
      }
    };
    ws.onclose = event => {
      if (this.ws !== ws) return;
      this.connected = false; clearTimeout(this.ackTimer);
      if ([4001, 4002, 4004].includes(event.code)) { this.closed = true; this.status(event.code === 4004 ? 'Комната закрыта' : 'Сессия недоступна. Войди заново.'); return; }
      this.status(this.closed ? 'Отключено' : 'Связь потеряна. Переподключение…');
      if (!this.closed) { this.reconnect = setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(8000, this.backoff * 2); }
    };
    ws.onerror = () => {};
  }
  attach({ state, apply, onError }) { this.state = state; this.onApply = apply; this.onError = onError; this.observed = clone(state.project); this.apply(); }
  sendSceneEvent(sceneId, packageId, data) {
    if (this.connected && this.ws.readyState === 1 && this.ws.bufferedAmount < 65536) {
      this.ws.send(JSON.stringify({ type: 'sceneEvent', sceneId, packageId, data }));
    }
  }
  selectAvatar(id) {
    if (!this.connected || this.ws.readyState !== 1 || this.avatarId === id) return;
    this.avatarId = id;
    this.ws.send(JSON.stringify({ type: 'avatar', sceneId: this.state.active.id, id }));
  }
  enqueue(op) {
    // Consecutive samples supersede one another, but never cross a lock,
    // delete, scene change or a batch already sent to the server.
    const last = this.pending.at(-1);
    if (last && last.id === op.id && last.sceneId === op.sceneId && isPose(last) && isPose(op)) Object.assign(last.patch, op.patch);
    else this.pending.push(op);
  }
  capture(method, figure, patch) {
    if (!this.state || this.applying || this.closed) return;
    if (method === 'updateFigure' && figure && patch && isPose({ scope: 'figure', patch })) {
      const sceneId = this.state.project.activeId;
      const previous = this.observed.scenes.find(s => s.id === sceneId)?.figures.find(f => f.id === figure.id);
      if (previous) {
        const changed = {};
        for (const key of Object.keys(patch)) {
          if (JSON.stringify(previous[key]) !== JSON.stringify(figure[key])) changed[key] = clone(figure[key]);
        }
        if (!Object.keys(changed).length) return;
        Object.assign(previous, changed);
        this.enqueue({ scope: 'figure', sceneId, id: figure.id, patch: changed });
        const now = performance.now();
        if (this.motionEnabled && this.connected && this.ws.readyState === 1 && this.ws.bufferedAmount < 65536 &&
            now - (this.lastMotion ?? -Infinity) >= 50) {
          this.lastMotion = now;
          this.ws.send(JSON.stringify({ type: 'motion', sceneId, id: figure.id, position: figure.position, rotation: figure.rotation }));
        }
        this.schedule(this.motionEnabled ? 300 : 80);
        return;
      }
    }
    const published = clone(this.state.project);
    // Bundled examples must be loaded from the public room server, never GM's localhost.
    if (this.session.role === 'gm') for (const record of published.extensions || []) for (const field of ['entry', 'manifestUrl']) {
      if (!record?.manifest?.[field]) continue;
      const url = new URL(record.manifest[field]);
      if (url.origin === window.location.origin && url.pathname.startsWith('/examples/extensions/')) record.manifest[field] = this.base + url.pathname;
    }
    const operations = diffProject(this.observed, published);
    if (!operations.length) return;
    this.observed = published;
    for (const op of operations) this.enqueue(op);
    this.schedule(80);
  }
  schedule(delay) {
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.flush(); }, delay);
  }
  flush() {
    if (!this.connected || this.inFlight || !this.pending.length || this.ws.readyState > 1) return;
    clearTimeout(this.timer); this.timer = null;
    const delay = 80 - (Date.now() - (this.lastSentAt || 0));
    if (delay > 0) { this.schedule(delay); return; }
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
    this.inFlight = { id, operations: this.pending.splice(0, 300) };
    this.sendBatch();
  }
  sendBatch() {
    this.lastSentAt = Date.now();
    this.ws.send(JSON.stringify({ type: 'operations', ...this.inFlight }));
    clearTimeout(this.ackTimer); this.ackTimer = setTimeout(() => { if (this.inFlight) this.ws.close(); }, 15000);
  }
  apply(moved = false) {
    if (!this.state) return;
    // Capture changes made since the last packet before replacing local state.
    this.capture();
    const project = clone(this.canonical);
    for (const operations of [this.inFlight?.operations || [], this.pending]) {
      try { applyOperations(project, operations); }
      catch { this.pending = []; this.inFlight = null; this.onError?.('Сцена изменилась: неподтверждённое действие отменено.'); }
    }
    this.observed = clone(project); this.applying = true;
    try { this.onApply(project, moved); } finally { this.applying = false; }
  }
  async waitForIdle() {
    this.capture(); const deadline = Date.now() + 15000;
    while (this.pending.length || this.inFlight) {
      if (!this.connected || this.closed || Date.now() > deadline) throw new Error('Не все изменения подтверждены сервером. Дождись связи и повтори действие.');
      this.flush(); await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  dispose() { this.closed = true; this.connected = false; clearTimeout(this.timer); clearTimeout(this.reconnect); clearTimeout(this.ackTimer); this.ws?.close(); this.storage.dispose(); this.listeners.clear(); this.state?.view?.models.clearMotion(); }
}
