import { applyOperations, clone, diffProject } from './protocol.js';
import { RoomStorage } from './storage.js';
import { normalizeViewpoint, sceneViewKey } from '../core/viewpoint.js';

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
    this.cameraKey = sceneViewKey(this.canonical); this.initialCamera = null; this.appliedCameraKey = null;
  }
  status(message) { this.message = message; for (const fn of this.listeners) fn(this); }
  connect() {
    if (this.closed) return;
    const url = new URL('/socket', this.base); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url); this.ws = ws; this.status('Подключение…');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', roomId: this.id, token: this.token }));
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws || this.closed) return;
      const message = JSON.parse(data);
      if (message.type === 'snapshot') {
        this.connected = true; this.backoff = 500; this.canonical = clone(message.project); this.revision = message.revision;
        this.members = message.members; this.catalog = message.assets; this.storage.update(this.catalog, this.canonical);
        this.apply(); this.status('В комнате'); if (this.inFlight) ws.send(JSON.stringify({ type: 'operations', ...this.inFlight })); else this.flush();
      } else if (message.type === 'patch') {
        if (message.revision < this.revision) return;
        applyOperations(this.canonical, message.operations); this.revision = message.revision;
        this.members = message.members; this.catalog = message.assets; this.storage.update(this.catalog, this.canonical); this.apply(); this.status('В комнате');
      } else if (message.type === 'camera-request') {
        if (this.session.role === 'gm') { this.cameraRequested = true; this.publishCamera(); }
      } else if (message.type === 'camera') {
        const camera = normalizeViewpoint(message.camera);
        if (camera && message.sceneId === this.canonical.activeId && `${message.sceneId}:${camera.perspective}` === sceneViewKey(this.canonical)) {
          this.initialCamera = { sceneId: message.sceneId, camera }; this.applyInitialCamera();
        }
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
      this.connected = false; clearTimeout(this.ackTimer); clearTimeout(this.cameraTimer);
      if ([4001, 4002, 4004].includes(event.code)) { this.closed = true; this.status(event.code === 4004 ? 'Комната закрыта' : 'Сессия недоступна. Войди заново.'); return; }
      this.status(this.closed ? 'Отключено' : 'Связь потеряна. Переподключение…');
      if (!this.closed) { this.reconnect = setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(8000, this.backoff * 2); }
    };
    ws.onerror = () => {};
  }
  attach({ state, apply, onError, readCamera, applyCamera }) {
    this.state = state; this.onApply = apply; this.onError = onError; this.readCamera = readCamera; this.onApplyCamera = applyCamera;
    this.observed = clone(state.project); this.apply(); this.publishCamera();
  }
  publishCamera() {
    clearTimeout(this.cameraTimer);
    if (!this.cameraRequested || !this.connected || this.closed || this.session.role !== 'gm') return;
    const camera = this.readCamera?.();
    if (!camera) { this.cameraTimer = setTimeout(() => this.publishCamera(), 100); return; }
    this.cameraRequested = false;
    this.ws.send(JSON.stringify({ type: 'camera', sceneId: this.canonical.activeId, camera }));
  }
  applyInitialCamera() {
    const key = sceneViewKey(this.canonical);
    if (this.session.role !== 'player' || this.appliedCameraKey === key || !this.initialCamera
      || `${this.initialCamera.sceneId}:${this.initialCamera.camera.perspective}` !== key) return;
    if (this.onApplyCamera?.(this.initialCamera.camera)) this.appliedCameraKey = key;
  }
  capture() {
    if (!this.state || this.applying || this.closed) return;
    const published = clone(this.state.project);
    // Bundled examples must be loaded from the public room server, never GM's localhost.
    if (this.session.role === 'gm') for (const record of published.extensions || []) for (const field of ['entry', 'manifestUrl']) {
      if (!record?.manifest?.[field]) continue;
      const url = new URL(record.manifest[field]);
      if (url.origin === window.location.origin && url.pathname.startsWith('/examples/extensions/')) record.manifest[field] = this.base + url.pathname;
    }
    const operations = diffProject(this.observed, published);
    if (!operations.length) return;
    this.observed = published; this.pending.push(...operations);
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 80);
  }
  flush() {
    if (!this.connected || this.inFlight || !this.pending.length) return;
    const delay = 80 - (Date.now() - (this.lastSentAt || 0));
    if (delay > 0) { if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.flush(); }, delay); return; }
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
    this.inFlight = { id, operations: this.pending.splice(0, 300) };
    this.lastSentAt = Date.now();
    this.ws.send(JSON.stringify({ type: 'operations', ...this.inFlight }));
    clearTimeout(this.ackTimer); this.ackTimer = setTimeout(() => { if (this.inFlight) this.ws.close(); }, 15000);
  }
  apply() {
    if (!this.state) return;
    // Capture changes made since the last packet before replacing local state.
    this.capture();
    const project = clone(this.canonical);
    for (const operations of [this.inFlight?.operations || [], this.pending]) {
      try { applyOperations(project, operations); }
      catch { this.pending = []; this.inFlight = null; this.onError?.('Сцена изменилась: неподтверждённое действие отменено.'); }
    }
    this.observed = clone(project); this.applying = true;
    const key = sceneViewKey(project);
    if (key !== this.cameraKey) { this.cameraKey = key; this.appliedCameraKey = null; this.initialCamera = null; }
    try { this.onApply(project); } finally { this.applying = false; }
    this.applyInitialCamera();
  }
  async waitForIdle() {
    this.capture(); const deadline = Date.now() + 15000;
    while (this.pending.length || this.inFlight) {
      if (!this.connected || this.closed || Date.now() > deadline) throw new Error('Не все изменения подтверждены сервером. Дождись связи и повтори действие.');
      this.flush(); await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  dispose() { this.closed = true; this.connected = false; clearTimeout(this.timer); clearTimeout(this.reconnect); clearTimeout(this.ackTimer); clearTimeout(this.cameraTimer); this.ws?.close(); this.storage.dispose(); this.listeners.clear(); }
}
