/* PerspectiveVTT Extension SDK v1 — MIT. See sdk/LICENSE. No build tool required. */
(() => {
  if (globalThis.HT) return;
  let port, counter = 0, readyResolve, readyReject;
  const pending = new Map(), listeners = new Map();
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  // Avoid unhandled rejection when a standalone extension page is opened outside the game.
  ready.catch(() => {});
  const timeout = setTimeout(() => { clearInterval(retry); readyReject(new Error('Открой дополнение внутри PerspectiveVTT.')); }, 15000);
  const connect = () => { if (parent !== window && document.readyState === 'complete') parent.postMessage({ type: 'hollowtable:connect', apiVersion: 1 }, '*'); };
  const retry = setInterval(connect, 250);
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'hollowtable:connected' || event.data.apiVersion !== 1 || !event.ports[0] || port) return;
    port = event.ports[0]; clearTimeout(timeout); clearInterval(retry);
    port.onmessage = ({ data }) => {
      if (data.type === 'response') {
        const job = pending.get(data.id); if (!job) return;
        pending.delete(data.id); clearTimeout(job.timer);
        data.error ? job.reject(new Error(data.error)) : job.resolve(data.result);
      } else if (data.type === 'event') for (const fn of listeners.get(data.name) || []) { try { Promise.resolve(fn(data.data)).catch(console.error); } catch (error) { console.error(error); } }
    };
    port.start(); readyResolve();
  });
  async function call(method, args = {}) {
    await ready;
    if (pending.size >= 20) throw new Error('Слишком много одновременных запросов.');
    return new Promise((resolve, reject) => {
      const id = String(++counter);
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Таймаут SDK: ${method}`)); }, 15000);
      pending.set(id, { resolve, reject, timer });
      try { port.postMessage({ type: 'request', id, method, args }); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  async function on(name, fn) {
    if (typeof fn !== 'function') throw new Error('Нужна функция обработчика.');
    if (name !== 'ui.action') await call('events.subscribe', { name });
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => { const set = listeners.get(name); set?.delete(fn); if (!set?.size && name !== 'ui.action') call('events.unsubscribe', { name }).catch(() => {}); };
  }
  globalThis.HT = Object.freeze({
    ready, on,
    session: { get: () => call('session.get') },
    scene: { get: () => call('scene.get'), list: () => call('scene.list'), open: id => call('scene.open', { id }), update: patch => call('scene.update', patch),
      getFigures: () => call('figures.get'), updateFigures: items => call('figures.update', { items }), addFigure: item => call('figures.add', item), removeFigures: ids => call('figures.remove', { ids }) },
    selection: { get: () => call('selection.get'), set: id => call('selection.set', { id }) },
    grid: { snap: (x, z) => call('grid.snap', { x, z }) },
    storage: { get: (scope = 'project', id) => call('storage.get', { scope, id }), getMany: ids => call('storage.getMany', { ids }), set: (scope, value, id) => call('storage.set', { scope, value, id }) },
    library: { list: () => call('library.list') },
    overlays: { set: items => call('overlays.set', { items }), clear: () => call('overlays.set', { items: [] }) },
    camera: { get: () => call('camera.get'), fit: () => call('camera.fit'), follow: id => call('camera.follow', { id }), release: () => call('camera.release') },
    ui: { notify: message => call('ui.notify', { message }), setActions: items => call('ui.actions', { items }), resize: (width, height) => call('ui.resize', { width, height }) },
  });
  window.addEventListener('pagehide', () => { clearTimeout(timeout); clearInterval(retry); port?.close(); for (const job of pending.values()) { clearTimeout(job.timer); job.reject(new Error('Страница закрыта.')); } pending.clear(); });
  connect();
})();
