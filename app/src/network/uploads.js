import { assetReferences } from './protocol.js';

export function createMaterialUploader({ getConnection, readAsset, onStatus, onError }) {
  const uploaded = new Set();
  let work = null, disposed = false, controller = null;
  const usable = connection => connection?.connected && !connection.closed && connection.session.role === 'gm';
  async function drain() {
    const attempted = new Set(), failed = new Set();
    while (!disposed) {
      const connection = getConnection();
      if (!usable(connection)) return;
      const refs = [...assetReferences(connection.canonical)];
      const id = refs.find(ref => !attempted.has(ref) && !uploaded.has(ref) && !connection.catalog.some(a => a.id === ref));
      if (!id) {
        onStatus(failed.size ? `Не удалось передать материалов: ${failed.size}. Повтори передачу.` : 'Материалы текущей сцены переданы.');
        return;
      }
      attempted.add(id);
      onStatus(`Передача материалов: ${attempted.size} / ${refs.length}…`);
      try {
        const asset = await readAsset(id);
        if (disposed || getConnection() !== connection || !usable(connection)) return;
        if (!assetReferences(connection.canonical).has(id)) continue;
        if (!asset) throw new Error('Файл отсутствует в библиотеке ГМа: ' + id);
        controller = new AbortController();
        const response = await fetch(`${connection.base}/api/rooms/${connection.id}/assets/${encodeURIComponent(id)}`, {
          method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ name: asset.name, kind: asset.kind })) },
          body: asset.blob, cache: 'no-store', credentials: 'omit', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
        });
        if (!response.ok) throw new Error((await response.json()).error || 'Ошибка передачи файла.');
        uploaded.add(id);
      } catch (error) {
        if (disposed) return;
        if (getConnection() === connection && assetReferences(connection.canonical).has(id)) { failed.add(id); onError(error); }
      } finally { controller = null; }
      // Re-read the current scene after every file, including a failed or obsolete one.
    }
  }
  return {
    get running() { return !!work; },
    request() {
      if (disposed || !usable(getConnection())) return Promise.resolve();
      if (!work) work = Promise.resolve().then(drain).finally(() => { work = null; });
      return work;
    },
    dispose() { disposed = true; controller?.abort(); },
  };
}
