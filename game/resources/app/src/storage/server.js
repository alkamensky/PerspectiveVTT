async function request(path, options) {
  let response;
  try { response = await fetch('/api/library/' + path, options); }
  catch { throw new Error(window.perspectiveDesktop ? 'Нет соединения с сервером игры. Перезапусти PerspectiveVTT.' : 'Нет соединения с сервером игры. Перезапусти start-windows.bat.'); }
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error || (window.perspectiveDesktop ? 'Нет доступа к библиотеке. Перезапусти PerspectiveVTT и проверь её папку через меню «Файл».' : 'Нет доступа к стандартной папке assets. Перезапусти сервер через start-windows.bat (Node.js).'));
  }
  return response;
}

export class ServerLibrary {
  async open() {
    const status = await (await request('status')).json();
    this.path = status.path; this.fresh = status.fresh;
    return this;
  }
  async loadProject() { return (await request('project')).json(); }
  async saveProject(project) {
    await request('project', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(project) });
  }
  async listAssets(kind) { return (await request('assets' + (kind ? '?kind=' + encodeURIComponent(kind) : ''))).json(); }
  async getAsset(id, { modelBytes = false } = {}) {
    const metadata = (await this.listAssets()).find(asset => asset.id === id);
    if (!metadata) return null;
    const response = await request('assets/' + encodeURIComponent(id));
    if (modelBytes && /\.glb$/i.test(metadata.name)) return { ...metadata, bytes: await response.arrayBuffer() };
    return { ...metadata, blob: await response.blob() };
  }
  async putAsset(record, preserveId = false) {
    const { blob, ...metadata } = record;
    return (await request('assets' + (preserveId ? '?preserveId=1' : ''), {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify(metadata)) }, body: blob,
    })).json();
  }
  async verify() { await request('verify', { method: 'POST' }); }
}
