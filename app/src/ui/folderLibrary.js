import { $ } from './dom.js';
import { restoreFolder, connectFolder, storageInfo, useDefaultFolder } from '../storage.js';

export async function initializeFolderStorage() {
  try { await restoreFolder((handle, label) => new Promise(resolve => {
    $('folder-permission-backdrop').hidden = false;
    $('folder-permission-name').textContent = label;
    $('folder-permission-open').onclick = async () => {
      try {
        const permission = await handle.requestPermission({ mode: 'readwrite' });
        if (permission !== 'granted') { $('folder-permission-status').textContent = 'Нужен доступ для чтения и сохранения библиотеки.'; return; }
        $('folder-permission-backdrop').hidden = true;
        resolve(true);
      } catch (error) { $('folder-permission-status').textContent = error.message; }
    };
  })); } catch (error) {
    // Default storage errors must not offer a browser directory picker as a fallback.
    if (localStorage.getItem('hollowtable-storage-mode') !== 'custom-folder') throw error;
    $('folder-permission-backdrop').hidden = false;
    $('folder-permission-status').textContent = error.message;
    $('folder-permission-open').textContent = 'Выбрать папку библиотеки';
    await new Promise(resolve => {
      $('folder-permission-open').onclick = async () => {
        try {
          const directory = await window.showDirectoryPicker({ id: 'hollowtable-library', mode: 'readwrite' });
          await connectFolder(null, directory);
          $('folder-permission-backdrop').hidden = true;
          resolve();
        } catch (error) { if (error.name !== 'AbortError') $('folder-permission-status').textContent = error.message; }
      };
    });
  }
}

export function installFolderLibrary({ state, notify, flush }) {
  const info = storageInfo();
  $('library-storage-name').textContent = info.connected ? info.label : 'Хранилище браузера';
  $('library-connect-folder').textContent = info.connected ? 'Сменить папку…' : 'Подключить папку…';
  $('library-default-folder').hidden = info.mode !== 'custom-folder';
  if (window.perspectiveDesktop) $('library-default-folder').textContent = 'Вернуться к основной библиотеке';
  $('library-default-folder').onclick = async () => {
    if (state.uiBusy) return;
    try { await flush(); useDefaultFolder(); location.reload(); }
    catch (error) { notify('Не удалось сохранить текущую библиотеку: ' + error.message, true); }
  };
  const supported = typeof window.showDirectoryPicker === 'function';
  $('library-connect-folder').disabled = !supported;
  $('library-storage-hint').textContent = info.mode === 'server' ? (window.perspectiveDesktop
    ? 'Материалы и сцены сохраняются в библиотеку. Открыть её папку можно через меню «Файл».'
    : 'Стандартная папка assets рядом с игрой. Все новые материалы и сцены сохраняются сюда автоматически.')
    : !supported ? 'Папку можно подключить в настольных Chrome и Edge.'
    : info.connected ? 'Файлы — в папках «Карты», «Персонажи», «Объекты». Сцены — в project.json.'
    : 'Новая папка: перенос текущей библиотеки. Готовая библиотека: открытие её сцен и материалов.';
  $('library-connect-folder').onclick = async () => {
    if (state.uiBusy) return;
    state.uiBusy = true;
    $('library-connect-folder').disabled = true;
    try {
      // Invoke the picker in the click gesture, before awaiting any disk writes.
      const selection = window.showDirectoryPicker({ id: 'hollowtable-library', mode: 'readwrite' });
      const [directory] = await Promise.all([selection, flush()]);
      $('folder-permission-backdrop').hidden = false;
      $('folder-permission-title').textContent = 'Перенос и проверка библиотеки';
      $('folder-permission-name').textContent = directory.name;
      $('folder-permission-status').textContent = 'Дождись окончания записи файлов. Старые копии будут очищены после проверки.';
      $('folder-permission-open').hidden = true;
      const result = await connectFolder(state.project, directory);
      if (!result.browserCleaned) notify('Папка подключена. Старую копию файлов в браузере не удалось очистить.', true);
      // Discard old GLB templates and reopen the authoritative project from the folder.
      location.reload();
    } catch (error) {
      $('folder-permission-backdrop').hidden = true;
      $('folder-permission-open').hidden = false;
      if (error.name !== 'AbortError') notify('Не удалось подключить папку: ' + error.message, true);
    }
    finally { state.uiBusy = false; $('library-connect-folder').disabled = false; }
  };
}
