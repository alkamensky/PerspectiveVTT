import { CATEGORIES } from './dom.js';
import { hudIcon } from './icons.js';
import { createFolder, foldersFor, moveToFolder, removeFolder } from '../core/libraryFolders.js';
import { ASSET_MIME } from './assetDrag.js';

export function createFolderUI({ state, persist, refresh }) {
  state.libraryFolder ||= {};
  state.shelfFolder ||= {};
  function changed() { persist(); refresh(); }
  function open(id) { state.libraryFolder[state.libraryCategory] = id; refresh(); }
  function dropTarget(element, category, folderId) {
    element.dataset.folderDrop = folderId || 'root';
    function accepted(asset) { return asset?.id && asset.origin === category && (category === 'scenes' ? asset.kind === 'scene' : ['glb', 'token', 'image', 'map'].includes(asset.kind)); }
    element.addEventListener('dragover', event => {
      if (!accepted(state.dragAsset)) return;
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; element.classList.add('is-drop-ready');
    });
    element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) element.classList.remove('is-drop-ready'); });
    element.addEventListener('drop', event => {
      element.classList.remove('is-drop-ready');
      let asset;
      try { asset = JSON.parse(event.dataTransfer.getData(ASSET_MIME)); } catch { return; }
      if (!accepted(asset)) return;
      event.preventDefault(); event.stopPropagation();
      moveToFolder(state.project, category, asset.characterId || asset.id, folderId); changed();
    });
  }
  function toolbar() {
    const category = state.libraryCategory;
    const current = foldersFor(state.project, category).find(folder => folder.id === state.libraryFolder[category]);
    const bar = document.createElement('div'); bar.className = 'folder-toolbar';
    const back = document.createElement('button'); back.type = 'button'; back.className = 'folder-breadcrumb';
    back.textContent = current ? `‹ ${CATEGORIES[category].title} / ${current.name}` : CATEGORIES[category].title;
    back.disabled = !current; back.onclick = () => open(null);
    if (current) { back.title = 'Назад в категорию · перетащи сюда, чтобы вынести из папки'; dropTarget(back, category, null); }
    const create = document.createElement('button'); create.type = 'button'; create.className = 'folder-create';
    create.innerHTML = hudIcon('folder') + hudIcon('plus'); create.title = 'Создать папку'; create.setAttribute('aria-label', 'Создать папку');
    create.onclick = () => {
      const name = prompt('Название папки', 'Новая папка');
      if (!name?.trim()) return;
      createFolder(state.project, category, name); changed();
    };
    bar.append(back, create);
    if (current) {
      const rename = document.createElement('button'); rename.type = 'button'; rename.textContent = '✎'; rename.title = 'Переименовать папку';
      rename.onclick = () => { const name = prompt('Название папки', current.name); if (name?.trim()) { current.name = name.trim().slice(0, 80); changed(); } };
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.title = 'Удалить папку, оставив содержимое';
      remove.onclick = () => {
        if (!confirm(`Удалить папку «${current.name}»? Её содержимое останется в категории.`)) return;
        removeFolder(state.project, category, current.id);
        state.libraryFolder[category] = state.shelfFolder[category] = null; changed();
      };
      bar.append(rename, remove);
    }
    return bar;
  }
  function card(folder, entries, shelf = false) {
    const card = document.createElement('button'); card.type = 'button';
    card.className = shelf ? 'asset-tile shelf-folder' : 'library-folder-card';
    card.dataset.folderId = folder.id; card.title = `${folder.name} · ${entries.length}`;
    dropTarget(card, folder.category, folder.id);
    card.setAttribute('aria-label', `Папка ${folder.name}`);
    const symbol = document.createElement('span'); symbol.className = 'folder-symbol';
    symbol.innerHTML = hudIcon('folder');
    const title = document.createElement('strong'); title.textContent = folder.name;
    const count = document.createElement('small'); count.textContent = String(entries.length);
    card.append(symbol, title, count);
    if (shelf) {
      const expanded = state.shelfFolder[folder.category] === folder.id;
      card.classList.toggle('expanded', expanded); card.setAttribute('aria-expanded', String(expanded));
      card.onclick = () => { state.shelfFolder[folder.category] = expanded ? null : folder.id; refresh(); };
    } else card.onclick = () => open(folder.id);
    return card;
  }
  return { toolbar, card };
}
