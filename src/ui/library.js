import { $, html, niceName } from './dom.js';
import { hudIcon } from './icons.js';
import { getAsset, listAssets } from '../storage.js';
import { createLibraryBrowser } from './libraryBrowser.js';
import { foldersFor, folderOf } from '../core/libraryFolders.js';
import { createFolderUI } from './libraryFolders.js';
import { attachPreview } from './previews.js';
import { bindAssetDrag } from './assetDrag.js';
import { characterCards, characterDescriptor } from '../core/characters.js';

export function createLibraryUI({
  state,
  commands,
  notify,
  persist,
  showAdd,
  showCameraPanel,
  refreshCameraBlock,
  activateAsset,
  changeTexture,
  changeMap,
  addFigure,
  openScene,
}) {
  const folderUI = createFolderUI({ state, persist, refresh: () => { renderShelf(); renderLibrary(); } });
  const browser = createLibraryBrowser({ state, activateAsset, libraryAction, showAdd, folderUI, closeLibrary: () => showLibrary(false) });
  let shelfRenderToken = 0;
  let libraryRenderToken = 0;
  function assetCard({ title, subtitle, kind, id = null, origin = '', activeItem = false, flag = '', preview = null }) {
    const tile = document.createElement('button');
    tile.type = 'button'; tile.className = `asset-tile ${activeItem ? 'active' : ''}`;
    tile.title = `${title} — ${kind === 'scene' ? 'Открыть сцену' : 'Перетащить на стол или нажать для добавления'}`;
    tile.setAttribute('aria-label', title);
    const art = origin === 'scenes' ? 'art-scene' : origin === 'maps' ? 'art-map' : origin === 'props' ? 'art-prop' : 'art-character';
    const symbol = hudIcon(({ scenes: 'scene', maps: 'map', characters: 'pawn', props: 'cube' })[origin] || 'cube');
    tile.innerHTML = `<span class="asset-art ${art}"><span class="art-symbol">${symbol}</span>${flag ? `<span class="tile-flag">${html(flag)}</span>` : ''}</span><span class="asset-meta"><strong>${html(title)}</strong><small>${html(subtitle)}</small></span>`;
    const data = preview?.isCharacter ? characterDescriptor(preview, state.view.is2d) : { kind, id, name: title, origin, base: preview?.base, modelSize: preview?.modelSize };
    tile.addEventListener('click', () => activateAsset(data));
    bindAssetDrag(tile, data);
    if (preview?.isCharacter) state.characterManager?.bind(tile, preview);
    preview = preview?.previewAsset || preview;
    if (preview && (!state.view.is2d || preview.kind === 'image' || preview.mediaType === 'image' || preview.config?.perspective === '2d')) {
      const token = shelfRenderToken;
      attachPreview(tile, preview, () => token === shelfRenderToken && state.shelfOpen);
    }
    return tile;
  }

  async function renderShelf() {
    const token = ++shelfRenderToken;
    $('asset-shelf').classList.toggle('is-closed', !state.shelfOpen);
    document.querySelectorAll('[data-category]').forEach(b => { b.classList.toggle('active', b.dataset.category === state.activeCategory && state.shelfOpen); b.setAttribute('aria-pressed', String(b.dataset.category === state.activeCategory && state.shelfOpen)); });
    $('selected-pill').style.bottom = state.shelfOpen ? '155px' : '70px';
    const shelf = $('shelf-content'); shelf.replaceChildren();
    if (!state.shelfOpen) return;
    const category = state.activeCategory;
    try {
      const kinds = category === 'maps' ? (state.view.is2d ? ['image'] : ['image', 'map']) : category === 'props' ? ['prop'] : ['figure'];
      let entries = category === 'scenes' ? state.project.scenes : (await Promise.all(kinds.map(type => listAssets(type)))).flat().sort((a,b) => b.createdAt-a.createdAt);
      if (category === 'characters') entries = characterCards(state.project, entries);
      if (token !== shelfRenderToken) return;
      function tile(item) {
        item = { ...item, base: state.project.assetBaseDefaults?.[item.id] ?? item.base, modelSize: state.project.assetSizeDefaults?.[item.id] ?? item.modelSize };
        const scene = category === 'scenes';
        return assetCard({ kind: scene ? 'scene' : item.kind === 'image' ? 'image' : item.mediaType === 'image' ? 'token' : item.kind === 'map' ? 'map' : 'glb', id: item.id, title: niceName(item.sourceName || item.name), origin: category, subtitle: '', preview: item, activeItem: scene && state.active?.id === item.id });
      }
      for (const folder of foldersFor(state.project, category)) {
        const members = entries.filter(item => folderOf(state.project, category, item.id) === folder.id);
        shelf.appendChild(folderUI.card(folder, members, true));
        if (state.shelfFolder[category] === folder.id) {
          const strip = document.createElement('div'); strip.className = 'shelf-folder-strip'; strip.setAttribute('aria-label', folder.name);
          for (const item of members) strip.appendChild(tile(item));
          if (!members.length) { const empty = document.createElement('span'); empty.textContent = 'Папка пуста'; strip.appendChild(empty); }
          shelf.appendChild(strip);
        }
      }
      for (const item of entries.filter(item => !folderOf(state.project, category, item.id))) shelf.appendChild(tile(item));
      if (category === 'characters') {
        shelf.append(assetCard({ kind: 'stock', title: 'Фигурка', origin: category, preview: { builtin: 'stock' } }), assetCard({ kind: 'robot', title: 'Мех', origin: category, preview: { builtin: 'robot' } }));
      }
      if (!shelf.children.length) { const empty = document.createElement('span'); empty.className = 'shelf-empty'; empty.textContent = 'Добавь материалы в библиотеке'; shelf.appendChild(empty); }
    } catch (e) { notify('Не удалось открыть библиотеку файлов: ' + e.message, true); }
  }

  function showLibrary(open, category = state.activeCategory) {
    $('library-backdrop').hidden = !open;
    if (open) { showCameraPanel(false); state.libraryCategory = category; renderLibrary(); }
    if (!open) ++libraryRenderToken;
    refreshCameraBlock();
  }

  async function renderLibrary() {
    const token = ++libraryRenderToken;
    if (state.libraryCategory !== 'characters') state.characterManager?.close();
    document.querySelectorAll('[data-library-category]').forEach(button => {
      const selected = button.dataset.libraryCategory === state.libraryCategory;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    const category = state.libraryCategory;
    const kinds = category === 'maps' ? (state.view.is2d ? ['image'] : ['image', 'map']) : category === 'props' ? ['prop'] : ['figure'];
    let entries;
    try {
      entries = category === 'scenes' ? [...state.project.scenes]
        : (await Promise.all(kinds.map(kind => listAssets(kind)))).flat();
    } catch (error) { notify('Не удалось открыть библиотеку: ' + error.message, true); return; }
    if (category === 'characters') entries = characterCards(state.project, entries);
    if (token !== libraryRenderToken) return;
    const allEntries = entries;
    const query = ($('library-search').value || '').trim().toLocaleLowerCase();
    const currentFolder = state.libraryFolder[category] || null;
    const folders = currentFolder ? [] : foldersFor(state.project, category).filter(folder => !query || folder.name.toLocaleLowerCase().includes(query));
    entries = entries.filter(item => query && !currentFolder || folderOf(state.project, category, item.id) === currentFolder);
    entries = entries.filter(item => (item.sourceName || item.name).toLocaleLowerCase().includes(query));
    if ($('library-sort').value === 'name') entries.sort((a, b) => a.name.localeCompare(b.name));
    else entries.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    await browser.render(entries, () => token === libraryRenderToken && !$('library-backdrop').hidden, folders, allEntries);
  }

  async function libraryAction(button) {
    if (state.uiBusy) { notify('Подожди окончания загрузки.'); return false; }
    const action = button.dataset.action; const id = button.dataset.id;
    if (action === 'edit-scene') { await openScene(id); showAdd('edit'); return; }
    if (action === 'add') { showAdd(); return; }
    if (action?.startsWith('import-')) {
      const input = ({ 'import-image':'texture-input','import-map':'map-input','import-figure':'figure-input','import-prop':'prop-input' })[action];
      if (input) $(input).click(); return;
    }
    if (action === 'remove-texture') return changeTexture(null);
    if (action === 'remove-map') return changeMap(null);
    if (action === 'apply-image') return changeTexture(id);
    if (action === 'apply-map') return changeMap(id);
    if (action === 'spawn-asset') return addFigure('glb', niceName((await getAsset(id))?.name), id, null, state.libraryCategory);
    if (action === 'open-scene') { await openScene(id); return renderLibrary(); }
    if (action === 'delete-scene') {
      const scene = state.project.scenes.find(s => s.id === id);
      if (!scene || state.project.scenes.length < 2 || !confirm(`Удалить сцену «${scene.name}»? Отменить нельзя.`)) return;
      commands.removeScene(id);
      if (state.active.id === id) await openScene(state.project.scenes[0].id); else { persist(); await renderShelf(); }
      await renderLibrary();
      return true;
    }
  }
  return { renderShelf, showLibrary, renderLibrary, libraryAction };
}
