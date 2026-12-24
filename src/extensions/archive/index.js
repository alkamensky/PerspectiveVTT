import { hudIcon } from '../../ui/icons.js';
import { annotate, selectArea } from './capture.js';
import { backup, listShots, removeShot, restore, saveShot } from './storage.js';

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
// Separate layers let the cover open without distorting the papers.
const folderArt = `
  <svg viewBox="0 0 100 90" width="84" height="76" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="archive-leather" x2="0.22" y2="1">
        <stop stop-color="#ffe2a1"/><stop offset=".42" stop-color="#ecad59"/><stop offset="1" stop-color="#b46a30"/>
      </linearGradient>
      <linearGradient id="archive-paper" x2="0" y2="1">
        <stop stop-color="#fff9e8"/><stop offset="1" stop-color="#ccb690"/>
      </linearGradient>
    </defs>
    <path d="M6 74 4 25q0-6 6-6h23l7 7h44q6 0 6 6l-2 43q0 7-7 7H13q-7 0-7-8Z"
      fill="#985129" stroke="#542f21" stroke-width="2"/>
    <path d="M5 38V25q0-5 5-5h22l7 7h44q6 0 6 6" fill="none" stroke="#ffcd75" stroke-width="2"/>
    <g class="archive-pages" stroke-linejoin="round">
      <g transform="rotate(-9 47 60)">
        <rect x="17" y="16" width="59" height="55" rx="3" fill="#80b8b2" stroke="#32545c" stroke-width="1.5"/>
        <path d="M23 22h23" stroke="#e2f2de" stroke-width="3"/>
      </g>
      <g transform="rotate(7 53 60)">
        <path d="M24 13h49l9 9v49H24Z" fill="url(#archive-paper)" stroke="#916947" stroke-width="1.6"/>
        <path d="M73 13v10l9-1" fill="#dbc79f" stroke="#ac8a62"/>
        <path d="M32 21h23m-23 5h36m-36 5h29" stroke="#ad9374" stroke-width="1.6"/>
        <path d="M61 12h8v15l-4-3-4 3Z" fill="#b14e38"/>
      </g>
      <g transform="rotate(-4 50 55)">
        <rect x="13" y="28" width="69" height="45" rx="3" fill="#fff1d2" stroke="#aa7d50" stroke-width="1.5"/>
        <path d="M19 34h17m4 0h24m-45 5h34" stroke="#a78b6e" stroke-width="1.8"/>
      </g>
    </g>
    <g class="archive-cover">
      <path d="M7 76 3 44q-1-6 5-6h30l6-5h47q6 0 5 6l-6 38q-1 6-8 6H14q-6 0-7-7Z"
        fill="url(#archive-leather)" stroke="#75401c" stroke-width="2" stroke-linejoin="round"/>
      <path d="M5 46q-1-6 4-6h30l6-5h46q4 0 3 5" fill="none" stroke="#ffebae" stroke-width="2"/>
      <path d="m9 45 4 31q0 2 3 2h64q4 0 5-3l5-36" fill="none" stroke="#915325" stroke-dasharray="3 2"/>
      <circle cx="50" cy="58" r="13" fill="#724327" stroke="#ffcf80" stroke-width="2"/>
      <circle cx="50" cy="58" r="10.5" fill="#243d48" stroke="#b37c44"/>
      <path d="m50 48 2.5 7.5L60 58l-7.5 2.5L50 68l-2.5-7.5L40 58l7.5-2.5Z" fill="#ffe1a0"/>
      <circle cx="50" cy="58" r="2" fill="#7c4c27"/>
    </g>
  </svg>`;
const colors = [
  ['Коралловый', '#ff594f'], ['Золотой', '#ffce54'], ['Мятный', '#41dfac'],
  ['Голубой', '#58baff'], ['Белый', '#ffffff'], ['Чёрный', '#11151b'],
];

function download(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function activate({ canvas, signal, setModal, notify }) {
  const style = document.createElement('link');
  style.rel = 'stylesheet'; style.href = new URL('./style.css', import.meta.url).href;
  document.head.append(style);
  const dock = document.createElement('div');
  dock.className = 'archive-dock';
  dock.innerHTML = `
    <button class="round-control" title="Снимок поля (Ctrl+Shift+S)" aria-label="Снимок поля" aria-keyshortcuts="Control+Shift+S">${hudIcon('camera')}</button>
    <button class="archive-folder" type="button" title="Архив" aria-label="Архив" aria-haspopup="dialog">${folderArt}</button>`;
  document.querySelector('.header-left').append(dock);
  const dialog = document.createElement('dialog');
  dialog.className = 'archive-window';
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  const pen = { color: colors[0][1], width: 4 };
  const previews = [];
  let busy = false;
  function clear() {
    for (const url of previews) URL.revokeObjectURL(url);
    previews.length = 0;
    dialog.replaceChildren();
  }
  function close() {
    if (busy) return;
    dialog.close(); clear(); setModal(false); canvas.focus();
  }
  signal.addEventListener('abort', () => {
    dialog.close(); clear(); dialog.remove(); dock.remove(); style.remove();
  }, { once: true });
  function screen(mode, label, content) {
    clear();
    dialog.dataset.mode = mode;
    dialog.setAttribute('aria-label', label);
    dialog.innerHTML = content;
    if (!dialog.open) { setModal(true); dialog.showModal(); }
    $('.exit').onclick = close;
    dialog.focus();
  }
  function status(message, error = false) {
    const target = $('[role=status]');
    if (target) { target.textContent = message; target.classList.toggle('error', error); }
    else notify(message, error);
  }
  async function run(task) {
    if (busy || signal.aborted) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    try { await task(); }
    catch (error) {
      if (!signal.aborted) status(error.name === 'QuotaExceededError'
        ? 'Нет места. Скачай снимок в PNG или освободи место в браузере.'
        : 'Не удалось выполнить действие. ' + error.message, true);
    } finally { busy = false; dialog.removeAttribute('aria-busy'); }
  }

  function capture() {
    if (signal.aborted || busy) return;
    // Freeze the rendered board once. No screen-sharing permissions, HUD, or
    // other windows. A second selection uses the same frame.
    const frame = document.createElement('canvas');
    frame.width = canvas.width; frame.height = canvas.height;
    frame.getContext('2d').drawImage(canvas, 0, 0);
    function select() {
      screen('select', 'Выделение области', `
        <div class="outline" hidden></div>
        <div class="hint">Выдели область поля <button class="exit">Отмена <kbd>Esc</kbd></button></div>`);
      dialog.prepend(frame);
      selectArea(frame, $('.outline'), $('.hint'), rect => edit(frame, rect, select));
    }
    select();
  }

  function edit(frame, rect, select) {
    screen('edit', 'Пометки на снимке', `
      <header>${hudIcon('camera')}<input class="title" maxlength="100" aria-label="Название снимка" autocomplete="off">
        <button class="reselect">Выделить заново</button></header>
      <div class="workbench"><canvas tabindex="-1" aria-label="Рисовать ручкой на снимке"></canvas></div>
      <div class="tools">
        <div class="palette" role="group" aria-label="Цвет ручки"></div>
        <input type="range" min="1" max="14" aria-label="Толщина ручки">
        <button class="undo" aria-label="Отменить штрих" title="Отменить штрих (Ctrl+Z)">↶</button>
        <button class="redo" aria-label="Повторить штрих" title="Повторить штрих (Ctrl+Y)">↷</button>
        <button class="png">Скачать PNG</button>
      </div>
      <footer><span role="status">Снимок останется на этом устройстве.</span>
        <button class="exit">Отмена</button><button class="save accent">Сохранить в архив</button></footer>`);
    const paper = $('canvas'), title = $('.title');
    title.placeholder = 'Снимок · ' + date.format(Date.now());
    for (const [label, color] of colors) {
      const swatch = document.createElement('button');
      swatch.title = label; swatch.setAttribute('aria-label', label);
      swatch.style.setProperty('--ink', color);
      swatch.setAttribute('aria-pressed', color === pen.color);
      swatch.onclick = () => {
        $('.palette [aria-pressed=true]').setAttribute('aria-pressed', 'false');
        swatch.setAttribute('aria-pressed', 'true'); pen.color = color;
      };
      $('.palette').append(swatch);
    }
    const size = $('input[type=range]');
    size.value = pen.width;
    size.oninput = () => { pen.width = Number(size.value); };
    annotate(frame, rect, paper, pen, $('.undo'), $('.redo'));
    $('.reselect').onclick = select;
    const png = () => new Promise((resolve, reject) => paper.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error('Не удалось получить PNG.')), 'image/png'));
    $('.png').onclick = () => run(async () => download(await png(), 'snapshot.png'));
    $('.save').onclick = () => run(async () => {
      const image = await png();
      signal.throwIfAborted();
      const id = await saveShot(title.value.trim() || title.placeholder, image);
      if (!signal.aborted) await gallery(id, 'Снимок сохранён.');
    });
  }

  async function gallery(selected, message = '') {
    const shots = await listShots();
    if (signal.aborted) return;
    screen('gallery', 'Архив', `
      <header>${hudIcon('folder')}<h2>Архив</h2><span class="count"></span>
        <button class="new accent" aria-keyshortcuts="Control+Shift+S">${hudIcon('camera')} Снимок <kbd>Ctrl+Shift+S</kbd></button>
        <button class="exit" aria-label="Закрыть архив">×</button></header>
      <div class="collection">
        <nav aria-label="Все снимки"></nav>
        <section>
          <div class="workbench"><img alt="Сохранённый снимок"></div>
          <div class="details"><strong></strong><button class="png">Скачать PNG</button>
            <button class="remove">Удалить</button><button class="keep" hidden>Оставить</button></div>
        </section>
      </div>
      <footer>
        <span role="status"></span>
        <button class="export">Скачать архив</button><button class="import">Импорт</button>
        <input type="file" accept=".pvttarchive" hidden aria-label="Файл архива">
      </footer>`);
    $('.new').onclick = capture;
    $('.count').textContent = shots.length;
    const local = 'Только в этом профиле и по этому адресу. Для переноса скачай архив.';
    status(message ? message + ' ' + local : local);
    $('.export').disabled = !shots.length;
    $('.export').onclick = () => download(backup(shots), 'PerspectiveVTT-' + new Date().toISOString().slice(0, 10) + '.pvttarchive');
    const file = $('input[type=file]');
    $('.import').onclick = () => file.click();
    file.onchange = () => {
      const source = file.files[0]; file.value = '';
      if (source) run(async () => {
        status('Проверяю архив…');
        const added = await restore(source, signal);
        if (!signal.aborted) await gallery(null, added ? 'Добавлено снимков — ' + added + '.' : 'Новых снимков нет.');
      });
    };
    if (!shots.length) {
      $('.collection').innerHTML = `<div class="empty">${hudIcon('folder')}<strong>В архиве пока нет снимков</strong>
        <button>Выделить область поля</button></div>`;
      $('.empty button').onclick = capture;
      return;
    }
    const remove = $('.remove'), keep = $('.keep');
    function confirm(value) {
      remove.textContent = value ? 'Да, удалить' : 'Удалить';
      keep.hidden = !value;
    }
    keep.onclick = () => confirm(false);
    for (const shot of shots) {
      const url = URL.createObjectURL(shot.image); previews.push(url);
      const item = document.createElement('button');
      item.innerHTML = '<img loading="lazy" alt=""><span><strong></strong><time></time></span>';
      item.querySelector('img').src = url;
      item.querySelector('strong').textContent = shot.title;
      item.querySelector('time').textContent = date.format(shot.created);
      function choose() {
        $('nav [aria-current]')?.removeAttribute('aria-current');
        item.setAttribute('aria-current', 'true');
        $('.workbench img').src = url;
        $('.details strong').textContent = shot.title;
        $('.png').onclick = () => download(shot.image, 'snapshot-' + shot.created + '.png');
        confirm(false);
        remove.onclick = () => {
          if (keep.hidden) return confirm(true);
          run(async () => { await removeShot(shot.id); if (!signal.aborted) await gallery(); });
        };
      }
      item.onclick = choose;
      $('nav').append(item);
      if (shot.id === selected || shot === shots[0]) choose();
    }
    $('nav [aria-current]').scrollIntoView({ block: 'nearest' });
  }

  const open = () => run(() => gallery());
  dock.firstElementChild.onclick = capture;
  dock.lastElementChild.onclick = open;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  dialog.addEventListener('click', event => { if (busy) event.stopImmediatePropagation(); }, true);
  window.addEventListener('keydown', event => {
    const ctrl = event.ctrlKey || event.metaKey;
    const snapshot = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey && event.code === 'KeyS';
    if (dialog.open) {
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (snapshot) {
        event.preventDefault();
        if (!event.repeat && dialog.dataset.mode === 'gallery') capture();
        return;
      }
      if (ctrl && dialog.dataset.mode === 'edit' && (event.code === 'KeyS' || !event.target.matches('.title'))) {
        const action = { KeyZ: event.shiftKey ? '.redo' : '.undo', KeyY: '.redo', KeyS: '.save' }[event.code];
        if (action) { event.preventDefault(); if (!busy) $(action).click(); }
      }
      return;
    }
    if (snapshot &&
        !document.querySelector('.modal-backdrop:not([hidden]), dialog[open]') &&
        !event.target.closest('input,textarea,select,[contenteditable]')) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (!event.repeat) capture();
    }
  }, { capture: true, signal });
  return { open };
}
