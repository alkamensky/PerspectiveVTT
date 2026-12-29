const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response?.ok) throw new Error(response?.error || 'Не удалось выполнить действие.');
  return response.value;
}

// Narrow campaign commands and a save-before-close hook; no raw Node or filesystem APIs.
contextBridge.exposeInMainWorld('perspectiveDesktop', {
  openTranscription: process.platform === 'win32' ? () => call('desktop:transcription') : undefined,
  captureTable: () => call('desktop:capture-table'),
  modules: {
    list: () => call('modules:list'),
    put: entry => call('modules:put', entry),
    remove: id => call('modules:remove', id),
  },
  campaigns: {
    list: () => call('campaigns:list'),
    create: input => call('campaigns:create', input),
    update: (id, input) => call('campaigns:update', id, input),
    open: id => call('campaigns:open', id),
    import: () => call('campaigns:import'),
  },
  backToMenu: () => call('campaigns:home'),
  quit: () => ipcRenderer.send('desktop:quit'),
  onCampaignsChanged(callback) {
    if (typeof callback === 'function') ipcRenderer.on('campaigns:changed', () => callback());
  },
  onBeforeClose(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.removeAllListeners('desktop:prepare-close');
    ipcRenderer.on('desktop:prepare-close', async (_event, requestId) => {
      try { await callback(); ipcRenderer.send('desktop:close-ready', { requestId, ok: true }); }
      catch (error) { ipcRenderer.send('desktop:close-ready', { requestId, ok: false, message: String(error?.message || error).slice(0, 1000) }); }
    });
    ipcRenderer.send('desktop:renderer-ready');
  },
});
