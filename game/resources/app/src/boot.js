// Startup diagnostics and self-hosted dependencies first.
// Pin versions in package.json for reproducible GLB loader behavior.
const $ = id => document.getElementById(id);
const sourceGroups = [
  { label: 'Локальные библиотеки', sources: [
    './node_modules/babylonjs/babylon.js',
    './node_modules/babylonjs-loaders/babylonjs.loaders.min.js'
  ], timeout: 15000 }
];
const failures = [];
let appStarted = false;
function status(message) {
  const title = $('active-title');
  if (title && !appStarted) title.textContent = message;
  const save = $('save-status');
  if (save && !appStarted) save.textContent = '○ Подключение 3D-движка';
}
function fail(message, details = '') {
  console.error('[PerspectiveVTT startup]', message, details);
  $('active-title').textContent = 'Ошибка запуска';
  const container = $('fatal-error');
  container.replaceChildren();
  const title = document.createElement('h2'); title.textContent = 'PerspectiveVTT не запустился';
  const desc = document.createElement('p'); desc.textContent = message;
  const help = document.createElement('p');
  help.textContent = window.perspectiveDesktop
    ? 'Перезапусти PerspectiveVTT. Если ошибка повторяется, открой «Помощь → Папка журналов». Библиотека и сцены хранятся отдельно от установки приложения.'
    : 'Рекомендуемая настройка: установите Node.js, распакуйте новую версию в отдельную папку и запустите start-windows.bat. Скрипт один раз скачает библиотеки, после чего они будут доступны локально без CDN.';
  const diag = document.createElement('pre'); diag.style.whiteSpace = 'pre-wrap'; diag.style.fontSize = '12px';
  diag.textContent = details || 'Дополнительных сведений нет.';
  const retry = document.createElement('button'); retry.textContent = 'Повторить запуск';
  retry.style.cssText = 'padding:12px 20px;background:#e7ac69;color:#101824;border:0;border-radius:8px;cursor:pointer;margin-top:18px';
  retry.addEventListener('click', () => location.reload());
  container.append(title, desc, help, diag, retry);
  container.hidden = false;
}
function addScript(src, timeout) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    let ended = false;
    const finish = (err) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      script.onload = null; script.onerror = null;
      if (err) { script.remove(); reject(err); } else resolve();
    };
    script.onload = () => finish(null);
    script.onerror = () => finish(new Error('Не удалось загрузить: ' + src));
    const timer = setTimeout(() => finish(new Error('Превышено время ожидания: ' + src)), timeout);
    document.head.append(script);
  });
}
async function prepareBabylon() {
  if (window.BABYLON?.Engine && window.BABYLON?.SceneLoader?.LoadAssetContainerAsync) return;
  for (const group of sourceGroups) {
    status('3D-движок: ' + group.label);
    try {
      if (!window.BABYLON?.Engine) await addScript(group.sources[0], group.timeout);
      if (!window.BABYLON?.Engine) throw new Error('Скрипт не создал BABYLON.Engine');
      await addScript(group.sources[1], group.timeout);
      if (!window.BABYLON?.SceneLoader?.LoadAssetContainerAsync) throw new Error('Загрузчик моделей не инициализирован');
      return;
    } catch (err) {
      failures.push(group.label + ': ' + err.message);
      console.warn('[PerspectiveVTT]', group.label, err);
    }
  }
  throw new Error('Локальные библиотеки Babylon.js не найдены. Выполни npm install на компьютере или сервере ГМа.');
}
window.addEventListener('error', e => {
  if (!appStarted && e.error) fail('Ошибка JavaScript при запуске: ' + e.message, `${e.filename}:${e.lineno}:${e.colno}`);
});
window.addEventListener('unhandledrejection', e => {
  if (!appStarted) fail('Ошибка инициализации: ' + (e.reason?.message || String(e.reason)));
});
try {
  await prepareBabylon();
  status('Инициализация сцены...');
  await import('./app.js');
  appStarted = true;
} catch (err) {
  fail(err.message || String(err), failures.join('\n'));
}
