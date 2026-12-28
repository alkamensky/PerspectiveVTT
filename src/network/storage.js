import { assetReferences } from './protocol.js';
import { roomFetch } from './room-http.js';

// The active scene owns requests and metadata. Only completed bytes survive
// a scene change, scoped to this connection and never persisted by the app.
export class RoomStorage {
  active = 0;
  queue = [];
  progress = 0;
  assets = new Map();
  cache = new Map();
  waiters = new Set();
  refs = new Set();
  #blobs = new Map();
  #bytes = 0;
  #disposed = false;
  constructor(connection, budget = 512 * 1024 ** 2) {
    this.connection = connection;
    this.budget = budget;
  }
  #remember(hash, blob) {
    if (!hash || !blob.size || blob.size > this.budget) return;
    // Map insertion order gives LRU eviction. Active promises keep their
    // own references even if the current scene alone exceeds the budget.
    if (this.#blobs.has(hash)) {
      this.#bytes -= this.#blobs.get(hash).size;
      this.#blobs.delete(hash);
    }
    this.#blobs.set(hash, blob);
    this.#bytes += blob.size;
    while (this.#bytes > this.budget) {
      const oldest = this.#blobs.keys().next().value;
      this.#bytes -= this.#blobs.get(oldest).size;
      this.#blobs.delete(oldest);
    }
  }
  update(assets, project) {
    if (this.#disposed) return;
    if (assets.some(a => !this.assets.has(a.id) || this.assets.get(a.id).delivery !== a.delivery)) this.progress++;
    this.refs = assetReferences(project);
    this.assets = new Map(assets.filter(a => this.refs.has(a.id)).map(a => [a.id, a]));
    for (const [id, entry] of this.cache) {
      const next = this.assets.get(id), prev = entry.metadata;
      if (!this.refs.has(id) || (prev && (!next || prev.hash !== next.hash || prev.delivery !== next.delivery))) {
        entry.controller.abort();
        this.cache.delete(id);
      }
    }
    for (const resolve of this.waiters) resolve(); this.waiters.clear();
  }
  async loadProject() { return structuredClone(this.connection.canonical); }
  async saveProject() { this.connection.capture(); }
  async listAssets(kind) { return [...this.assets.values()].filter(a => !kind || a.kind === kind); }
  async putAsset() { throw new Error('Материалы партии добавляет ГМ из своей библиотеки.'); }
  async getAsset(id) {
    if (!id) return null;
    if (this.#disposed || !this.refs.has(id)) throw new Error('Материал больше не относится к сцене.');
    if (this.cache.has(id)) return this.cache.get(id).promise;
    const controller = new AbortController();
    const entry = { controller };
    const promise = (async () => {
      let deadline = Date.now() + 120000, progress = this.progress;
      while (!this.assets.has(id) || this.assets.get(id).delivery === 'legacy') {
        controller.signal.throwIfAborted();
        if (progress !== this.progress) { deadline = Date.now() + 120000; progress = this.progress; }
        if (Date.now() > deadline) throw new Error('ГМ ещё не передал материал. Переподключись после загрузки.');
        await new Promise(resolve => { const finish = () => { clearTimeout(timer); this.waiters.delete(finish); resolve(); }; const timer = setTimeout(finish, 1000); this.waiters.add(finish); });
      }
      controller.signal.throwIfAborted();
      const metadata = entry.metadata = this.assets.get(id);
      if (metadata.delivery === 'placeholder') return metadata;
      const cached = this.#blobs.get(metadata.hash);
      if (cached) {
        this.#remember(metadata.hash, cached);
        return { ...metadata, blob: cached };
      }
      // Leave bandwidth and browser connections for other scene resources.
      // Waiting for the GM to prepare a file must never reserve a slot.
      if (this.active >= 3) await new Promise(resolve => this.queue.push(resolve));
      else this.active++;
      try {
        controller.signal.throwIfAborted();
        const response = await roomFetch(this.connection.base, `/api/rooms/${this.connection.id}/assets/${encodeURIComponent(id)}`, {
          token: this.connection.token, signal: controller.signal,
        });
        if (!response.ok) throw new Error('Материал недоступен.');
        const blob = await response.blob();
        controller.signal.throwIfAborted();
        this.#remember(metadata.hash, blob);
        return { ...metadata, blob };
      } finally {
        if (this.queue.length) this.queue.shift()();
        else this.active--;
      }
    })();
    entry.promise = promise;
    this.cache.set(id, entry);
    promise.catch(() => { if (this.cache.get(id) === entry) this.cache.delete(id); });
    return promise;
  }
  dispose() {
    this.#disposed = true;
    for (const e of this.cache.values()) e.controller.abort();
    this.cache.clear();
    this.assets.clear();
    this.refs.clear();
    this.#blobs.clear();
    this.#bytes = 0;
    for (const fn of this.waiters) fn();
  }
}
