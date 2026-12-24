import { assetReferences } from './protocol.js';

// No IndexedDB, Cache API or disk library: only this scene's in-memory blobs.
export class RoomStorage {
  active = 0;
  queue = [];
  progress = 0;
  constructor(connection) { this.connection = connection; this.assets = new Map(); this.cache = new Map(); this.waiters = new Set(); }
  update(assets, project) {
    if (assets.some(a => !this.assets.has(a.id) || this.assets.get(a.id).delivery !== a.delivery)) this.progress++;
    this.assets = new Map(assets.map(a => [a.id, a])); const refs = assetReferences(project);
    for (const [id, entry] of this.cache) if (!refs.has(id)) { entry.controller.abort(); this.cache.delete(id); }
    for (const resolve of this.waiters) resolve(); this.waiters.clear();
  }
  async loadProject() { return structuredClone(this.connection.canonical); }
  async saveProject() { this.connection.capture(); }
  async listAssets(kind) { return [...this.assets.values()].filter(a => !kind || a.kind === kind); }
  async putAsset() { throw new Error('Материалы партии добавляет ГМ из своей библиотеки.'); }
  async getAsset(id) {
    if (!id) return null;
    if (this.cache.has(id)) return this.cache.get(id).promise;
    const controller = new AbortController();
    const promise = (async () => {
      let deadline = Date.now() + 120000, progress = this.progress;
      while (!this.assets.has(id) || this.assets.get(id).delivery === 'legacy') {
        if (controller.signal.aborted || !assetReferences(this.connection.canonical).has(id)) throw new Error('Материал больше не относится к сцене.');
        if (progress !== this.progress) { deadline = Date.now() + 120000; progress = this.progress; }
        if (Date.now() > deadline) throw new Error('ГМ ещё не передал материал. Переподключись после загрузки.');
        await new Promise(resolve => { const finish = () => { clearTimeout(timer); this.waiters.delete(finish); resolve(); }; const timer = setTimeout(finish, 1000); this.waiters.add(finish); });
      }
      const metadata = this.assets.get(id);
      if (metadata.delivery === 'placeholder') return metadata;
      // Leave bandwidth and browser connections for other scene resources.
      // Waiting for the GM to prepare a file must never reserve a slot.
      if (this.active >= 3) await new Promise(resolve => this.queue.push(resolve));
      else this.active++;
      try {
        controller.signal.throwIfAborted();
        const response = await fetch(`${this.connection.base}/api/rooms/${this.connection.id}/assets/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${this.connection.token}` }, cache: 'no-store', credentials: 'omit', signal: controller.signal });
        if (!response.ok) throw new Error('Материал недоступен.');
        return { ...metadata, blob: await response.blob() };
      } finally {
        if (this.queue.length) this.queue.shift()();
        else this.active--;
      }
    })();
    this.cache.set(id, { promise, controller }); promise.catch(() => { if (this.cache.get(id)?.promise === promise) this.cache.delete(id); });
    return promise;
  }
  dispose() { for (const e of this.cache.values()) e.controller.abort(); this.cache.clear(); for (const fn of this.waiters) fn(); }
}
