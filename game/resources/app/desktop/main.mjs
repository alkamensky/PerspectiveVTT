import { app, BrowserWindow, Menu, dialog, ipcMain, shell, utilityProcess, protocol, net, session } from 'electron';
import { mkdir, readFile, writeFile, rename, appendFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { desktopDataPaths } from './paths.mjs';
import { CampaignStore } from './campaigns.mjs';

const MENU_URL = 'perspective://app/menu';
protocol.registerSchemesAsPrivileged([{ scheme: 'perspective', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setName('PerspectiveVTT');
if (process.env.PERSPECTIVEVTT_USER_DATA) app.setPath('userData', process.env.PERSPECTIVEVTT_USER_DATA);
mkdirSync(app.getPath('userData'), { recursive: true });
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();

let mainWindow, menuWindow, worker, workerExit, service, store, logFile, settingsFile;
let settings = {}, switching = false, quitting = false, allowQuit = false;
const rendererReady = new Set(), closeRequests = new Map();
const appRoot = app.getAppPath();
function log(message) { if (logFile) void appendFile(logFile, new Date().toISOString() + ' ' + String(message).replace(/\s+$/, '') + '\n').catch(() => {}); }
function trusted(event, menuOnly = false) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  if (event.senderFrame.url === MENU_URL) return true;
  if (menuOnly || !service) return false;
  try { return new URL(event.senderFrame.url).origin === new URL(service.url).origin; } catch { return false; }
}
ipcMain.on('desktop:renderer-ready', event => { if (trusted(event)) rendererReady.add(event.sender.id); });
ipcMain.on('desktop:close-ready', (event, result) => {
  if (trusted(event) && typeof result?.requestId === 'string') closeRequests.get(result.requestId)?.(result);
});
ipcMain.on('desktop:quit', event => { if (trusted(event)) void requestQuit(); });
function handle(channel, action, menuOnly = true) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event, menuOnly)) return { ok: false, error: 'Действие доступно только в окне PerspectiveVTT.' };
    try { return { ok: true, value: await action(...args) }; }
    catch (error) { log(error.stack || error); return { ok: false, error: error.message }; }
  });
}
handle('campaigns:list', () => store.list());
handle('campaigns:create', input => store.create(input));
handle('campaigns:update', (id, input) => store.update(id, input));
handle('campaigns:open', id => openCampaign(id));
handle('campaigns:home', () => returnToMenu(), false);
handle('campaigns:import', () => importCampaign());
handle('modules:list', () => store.modules(), false);
handle('modules:put', entry => store.modules({ put: entry }), false);
handle('modules:remove', id => store.modules({ remove: id }), false);
// Only the trusted desktop table may show the local panel. Starting and
// stopping audio requires a separate action in the panel. No arguments,
// recordings or file paths cross the renderer bridge.
let recorder;
handle('desktop:transcription', async () => {
  if (mainWindow === menuWindow || switching || quitting || process.platform !== 'win32') {
    throw new Error('Открой стол в приложении для Windows.');
  }
  if (recorder?.exitCode === null && recorder.stdin.writable) {
    recorder.stdin.write('focus\n');
    return;
  }
  const child = spawn(join(appRoot, 'desktop', 'recorder', 'Replika.exe'), ['--vtt'], {
    cwd: appRoot, windowsHide: false, stdio: ['pipe', 'ignore', 'ignore'],
  });
  recorder = child;
  const clear = () => { if (recorder === child) recorder = null; };
  child.once('exit', clear);
  child.stdin.on('error', clear);
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', () => { clear(); reject(new Error('Проверь установку модуля «Реплика».')); });
  });
  child.unref();
  child.stdin.unref?.();
}, false);
// The trusted table can read its own composited viewport, including the
// sandboxed game. No display picker, OS capture or access from subframes.
handle('desktop:capture-table', async () => {
  if (mainWindow === menuWindow || switching || quitting) throw new Error('Сначала открой игровую сцену.');
  const image = await mainWindow.webContents.capturePage();
  if (image.isEmpty()) throw new Error('Не удалось получить кадр игровой сцены.');
  return image.toPNG();
}, false);

async function saveSettings(next) {
  await writeFile(settingsFile + '.tmp', JSON.stringify(next, null, 2));
  await rename(settingsFile + '.tmp', settingsFile); settings = next;
}
async function flushRenderer() {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady.has(mainWindow.webContents.id) || mainWindow.webContents.isCrashed()) return;
  const requestId = randomUUID();
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => { closeRequests.delete(requestId); resolve({ ok: false, message: 'Не удалось дождаться сохранения. Приложение не ответило за 20 секунд.' }); }, 20000);
    closeRequests.set(requestId, value => { clearTimeout(timer); closeRequests.delete(requestId); resolve(value); });
    mainWindow.webContents.send('desktop:prepare-close', requestId);
  });
  if (!result.ok) throw new Error(result.message || 'Не удалось сохранить проект.');
}
async function stopServer() {
  if (!worker || !worker.pid) { service = null; return; }
  worker.postMessage({ type: 'stop' });
  let timer;
  const stopped = await Promise.race([workerExit.then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), 20000); })]);
  clearTimeout(timer);
  if (!stopped) { log('Server shutdown exceeded 20 seconds; stopping utility process.'); worker.kill(); await workerExit; }
  worker = null; service = null;
}
async function requestQuit() {
  if (quitting || switching) return;
  quitting = true;
  try {
    try { await flushRenderer(); }
    catch (error) {
      const choice = await dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Сохранение PerspectiveVTT', message: 'Не удалось завершить сохранение.', detail: error.message,
        buttons: ['Остаться', 'Выйти без сохранения'], defaultId: 0, cancelId: 0 });
      if (choice.response !== 1) return;
    }
    mainWindow?.hide(); await store?.queue; await stopServer();
    allowQuit = true; app.quit();
  } catch (error) { log(error.stack || error); mainWindow?.show(); dialog.showErrorBox('PerspectiveVTT', error.message); }
  finally { if (!allowQuit) quitting = false; }
}
function menuChanged() { if (menuWindow && mainWindow === menuWindow && !menuWindow.isDestroyed()) menuWindow.webContents.send('campaigns:changed'); }
async function importCampaign() {
  if (switching || quitting || mainWindow !== menuWindow) throw new Error('Сначала вернись в главное меню.');
  const result = await dialog.showOpenDialog(mainWindow, { title: 'Кампания PerspectiveVTT', defaultPath: settings.libraryPath, properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  const added = await store.addExisting(result.filePaths[0]); menuChanged(); return added;
}
function makeMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Файл', submenu: [
      { label: 'Главное меню', enabled: !!service, click: () => { void returnToMenu().catch(error => dialog.showErrorBox('PerspectiveVTT', error.message)); } },
      { label: service ? 'Открыть папку кампании' : 'Открыть папку кампаний', click: () => { void shell.openPath(service?.libraryPath || store.directory); } },
      { label: 'Открыть кампанию из папки…', enabled: !service, click: () => { void importCampaign().catch(error => dialog.showErrorBox('PerspectiveVTT', error.message)); } },
      { type: 'separator' }, { label: 'Выйти', accelerator: 'Alt+F4', click: () => { void requestQuit(); } },
    ] },
    { label: 'Вид', submenu: [
      { label: 'Крупнее интерфейс', role: 'zoomIn' }, { label: 'Мельче интерфейс', role: 'zoomOut' },
      { label: 'Исходный масштаб', role: 'resetZoom' }, { type: 'separator' }, { label: 'Полный экран', role: 'togglefullscreen' },
    ] },
    { label: 'Помощь', submenu: [
      { label: 'Папка журналов', click: () => { void shell.openPath(app.getPath('logs')); } },
      { label: 'О PerspectiveVTT', click: () => { void dialog.showMessageBox(mainWindow, { title: 'PerspectiveVTT', message: 'PerspectiveVTT · ' + app.getVersion(), detail: 'Виртуальный стол для настольных ролевых игр.\nИгроки подключаются по ссылке через браузер.' }); } },
    ] },
  ]));
}
function createWindow(partition, bounds) {
  const window = new BrowserWindow({ width: 1440, height: 960, ...bounds, minWidth: 900, minHeight: 640, show: false,
    title: 'PerspectiveVTT', backgroundColor: '#0e161e', icon: join(appRoot, 'desktop', 'icon.png'),
    webPreferences: { partition, preload: join(appRoot, 'desktop', 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } });
  const web = window.webContents;
  web.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame) rendererReady.delete(web.id); });
  const isLocal = value => {
    if (value === MENU_URL) return true;
    if (!service) return false;
    try { const url = new URL(value); return url.origin === new URL(service.url).origin && ['/', '/index.html'].includes(url.pathname); } catch { return false; }
  };
  web.on('will-navigate', (event, url) => { if (!isLocal(url)) event.preventDefault(); });
  web.on('will-redirect', (event, url, _inPlace, isMainFrame) => { if (isMainFrame && !isLocal(url)) event.preventDefault(); });
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  web.session.setPermissionRequestHandler((contents, permission, callback, details) => {
    let local = false;
    try { local = !!service && details.isMainFrame && new URL(details.requestingUrl).origin === new URL(service.url).origin; } catch { /* deny opaque extension origins */ }
    callback(contents === web && local && ['clipboard-sanitized-write', 'pointerLock', 'fullscreen', 'fileSystem'].includes(permission));
  });
  window.on('close', event => { if (!allowQuit) { event.preventDefault(); void requestQuit(); } });
  return window;
}
async function startServer(record) {
  const current = utilityProcess.fork(join(appRoot, 'desktop', 'server-worker.mjs'), [], { cwd: appRoot, stdio: 'pipe', serviceName: 'PerspectiveVTT Server',
    env: { ...process.env, HOLLOWTABLE_ASSETS: record.libraryPath, HOLLOWTABLE_ROOMS: record.roomsPath, HOLLOWTABLE_OPEN_BROWSER: '0' } });
  worker = current;
  current.stdout.on('data', bytes => log(bytes)); current.stderr.on('data', bytes => log(bytes));
  workerExit = new Promise(resolve => current.once('exit', resolve));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { current.kill(); reject(new Error('Сервер не запустился за 30 секунд. Подробности сохранены в журнале приложения.')); }, 30000);
    current.once('exit', code => { clearTimeout(timeout); reject(new Error('Сервер завершился при запуске (код ' + code + ').')); });
    current.on('message', message => {
      if (message?.type === 'ready') { clearTimeout(timeout); resolve(message); }
      else if (message?.type === 'failed') { clearTimeout(timeout); reject(new Error(message.code === 'EADDRINUSE'
        ? 'Локальный порт занят. Закрой прежний сервер PerspectiveVTT и повтори открытие кампании.' : message.message)); }
    });
  });
}
async function openCampaign(id) {
  if (switching || quitting || mainWindow !== menuWindow) throw new Error('Дождись завершения текущего перехода.');
  const record = store.get(id); switching = true;
  let tableWindow;
  try {
    // Do not recreate a missing linked library as a new empty campaign.
    await readFile(join(record.libraryPath, 'project.json'));
    service = await startServer(record);
    tableWindow = createWindow('persist:campaign-' + record.id, menuWindow.getBounds());
    mainWindow = tableWindow;
    await tableWindow.loadURL(service.url);
    await store.markOpened(id);
    menuWindow.hide(); tableWindow.show(); tableWindow.focus(); makeMenu(); menuChanged();
    const current = worker;
    current.once('exit', code => {
      if (worker === current && !switching && !quitting && !allowQuit) {
        dialog.showErrorBox('Сервер PerspectiveVTT остановился', 'Сервер неожиданно завершился (код ' + code + '). Перезапусти приложение. Журнал: ' + logFile);
        allowQuit = true; app.quit();
      }
    });
    if (service.roomStartupError) await dialog.showMessageBox(tableWindow, { type: 'warning', title: 'Подключение игроков', message: 'Кампания открыта, но сервер для игроков не запущен.', detail: service.roomStartupError });
  } catch (error) {
    tableWindow?.destroy(); mainWindow = menuWindow; await stopServer(); menuWindow.show(); throw error;
  } finally { switching = false; }
}
async function returnToMenu() {
  if (mainWindow === menuWindow) return;
  if (switching || quitting) throw new Error('Дождись завершения текущего перехода.');
  switching = true;
  try {
    await flushRenderer();
    const tableWindow = mainWindow, bounds = tableWindow.getBounds();
    await stopServer();
    mainWindow = menuWindow; menuWindow.setBounds(bounds); tableWindow.destroy();
    menuWindow.show(); menuWindow.focus(); makeMenu(); menuChanged();
  } finally { switching = false; }
}
async function start() {
  await mkdir(app.getPath('userData'), { recursive: true });
  app.setAppLogsPath(join(app.getPath('userData'), 'logs')); await mkdir(app.getPath('logs'), { recursive: true });
  settingsFile = join(app.getPath('userData'), 'desktop.json'); logFile = join(app.getPath('logs'), 'desktop.log');
  try { settings = JSON.parse(await readFile(settingsFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Не удалось прочитать настройки: ' + settingsFile + '\n' + error.message); }
  const paths = await desktopDataPaths({ appRoot, executable: app.getPath('exe'), userData: app.getPath('userData'), settings });
  store = await new CampaignStore(process.env.PERSPECTIVEVTT_CAMPAIGNS || join(app.getPath('userData'), 'data', 'campaigns')).open({ legacyLibrary: paths.assets, legacyRooms: paths.rooms });
  await saveSettings({ ...settings, libraryPath: paths.assets, roomsPath: paths.rooms });
  const assets = new Map([['/menu', 'menu.html'], ['/menu.css', 'menu.css'], ['/src/ui/campaignMenu.js', 'src/ui/campaignMenu.js'], ['/desktop/icon.svg', 'desktop/icon.svg']]);
  session.fromPartition('persist:menu').protocol.handle('perspective', request => {
    const url = new URL(request.url), file = assets.get(url.pathname);
    if (url.hostname !== 'app' || !file || request.method !== 'GET') return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(join(appRoot, file)).href);
  });
  app.setAppUserModelId('org.perspectivevtt.desktop');
  menuWindow = createWindow('persist:menu'); mainWindow = menuWindow;
  makeMenu(); await menuWindow.loadURL(MENU_URL); menuWindow.show();
}
if (ownsInstance) {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.on('before-quit', event => { if (!allowQuit) { event.preventDefault(); void requestQuit(); } });
  app.on('window-all-closed', () => { if (!allowQuit) void requestQuit(); });
  void app.whenReady().then(start).catch(async error => {
    log(error.stack || error); dialog.showErrorBox('PerspectiveVTT не запустился', error.message + (logFile ? '\n\nЖурнал: ' + logFile : ''));
    quitting = true; await stopServer(); allowQuit = true; app.quit();
  });
}
