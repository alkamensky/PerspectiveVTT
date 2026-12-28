import { $, html, gridLabel, niceName } from './dom.js';
import { attachPreview } from './previews.js';
import { bindAssetDrag } from './assetDrag.js';
import { characterDescriptor } from '../core/characters.js';

export function createLibraryBrowser({ state, activateAsset, libraryAction, showAdd, closeLibrary, folderUI }) {
  const menu = document.createElement('div');
  menu.className = 'scene-context-menu';
  menu.popover = 'auto';
  menu.tabIndex = -1;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.dataset.action = 'delete-scene';
  remove.textContent = 'Удалить';
  remove.onclick = () => menu.hidePopover();
  menu.append(remove);
  menu.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.hidePopover();
    }
  };
  const body = $('library-body');
  body.addEventListener('scroll', () => menu.hidePopover());

  function sceneMenu(event, scene) {
    event.preventDefault();
    remove.dataset.id = scene.id;
    remove.disabled = state.project.scenes.length < 2;
    remove.title = remove.disabled ? 'В проекте должна остаться хотя бы одна сцена' : '';
    menu.showPopover();
    menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight)) + 'px';
    (remove.disabled ? menu : remove).focus({ preventScroll: true });
  }

  async function render(entries, isCurrent, folders = [], allEntries = entries) {
    body.replaceChildren();
    if (state.libraryCategory === 'scenes') body.append(menu);
    const heading = document.createElement('div');
    heading.className = 'library-results';
    heading.textContent = `${state.libraryFolder[state.libraryCategory] ? entries.length : allEntries.length} ${state.libraryCategory === 'scenes' ? 'сцен' : 'материалов'} · Перетащи в папку или за край окна на стол`;
    body.append(folderUI.toolbar(), heading);
    const grid = document.createElement('div');
    grid.className = 'library-grid';
    body.appendChild(grid);
    for (const folder of folders) grid.appendChild(folderUI.card(folder, allEntries.filter(item => state.project.libraryMembership?.[state.libraryCategory]?.[item.id] === folder.id)));
    if (!entries.length && !folders.length) {
      const empty = document.createElement('button');
      empty.className = 'library-empty';
      empty.innerHTML = '<span>＋</span><strong>Здесь пока пусто</strong><small>Добавь материалы или измени поиск</small>';
      empty.onclick = () => showAdd();
      grid.appendChild(empty);
    }
    for (let item of entries) {
      item = { ...item, base: state.project.assetBaseDefaults?.[item.id] ?? item.base, modelSize: state.project.assetSizeDefaults?.[item.id] ?? item.modelSize };
      const scene = item.figures ? item : null;
      const image = item.kind === 'image';
      const name = scene ? item.name : niceName(item.sourceName || item.name);
      const descriptor = item.isCharacter ? characterDescriptor(item, state.view.is2d) : scene ? { kind: 'scene', id: item.id, name, origin: 'scenes' }
        : { kind: image ? 'image' : item.mediaType === 'image' ? 'token' : item.kind === 'map' ? 'map' : 'glb', id: item.id, name, origin: state.libraryCategory, base: item.base, modelSize: item.modelSize };
      const card = document.createElement('article');
      card.className = 'library-asset-card';
      const art = document.createElement('button');
      art.type = 'button'; art.className = `library-card-art category-${state.libraryCategory}`;
      bindAssetDrag(art, descriptor);
      art.title = `${name} — перетащи на стол или открой двойным нажатием`;
      const format = item.isCharacter ? [item.tokenAssetId ? '2D' : '', item.modelAssetId ? '3D' : ''].filter(Boolean).join(' · ') :
        scene && item.config.perspective === 'package' ? 'Игровая ' + item.config.dimension.toUpperCase() :
        scene && item.config.perspective === 'game' ? 'От первого лица' :
        scene ? `${item.config.perspective === '2d' ? '2D' : '3D'} · ${gridLabel(item.config.grid)}` : image || item.mediaType === 'image' ? '2D' : item.sourceFormat || 'GLB';
      art.innerHTML = `<span class="asset-format">${html(format)}</span><span class="library-card-symbol">${scene ? '▧' : image ? '▰' : '◈'}</span>`;
      const select = () => { for (const child of grid.children) child.classList.remove('is-selected'); card.classList.add('is-selected'); };
      art.onclick = select;
      const useAsset = async () => { await activateAsset(descriptor); closeLibrary(); };
      art.addEventListener('dblclick', useAsset);
      const footer = document.createElement('div'); footer.className = 'library-card-footer';
      const title = document.createElement('strong'); title.textContent = name; title.title = name;
      const detail = document.createElement('small');
      detail.textContent = item.isCharacter ? '' : scene ? `${item.config.cols} × ${item.config.rows}${item.id === state.active?.id ? ' · Открыта' : ''}` : item.sourceName || item.name;
      const use = document.createElement('button'); use.className = 'library-use';
      if (scene?.config.perspective === 'package') {
        detail.textContent = 'Scene SDK 1' + (item.id === state.active?.id ? ' · Открыта' : '');
        art.classList.add('package-art', 'package-' + item.config.dimension);
        art.querySelector('.library-card-symbol').textContent = item.config.dimension.toUpperCase();
      }
      use.textContent = scene ? 'Открыть' : 'На стол';
      use.onclick = useAsset;
      footer.append(title, detail, use);
      if (item.isCharacter) {
        const edit = document.createElement('button'); edit.className = 'character-edit'; edit.textContent = '✎'; edit.title = 'Свойства персонажа';
        edit.onclick = () => state.characterManager.show(item.id); footer.appendChild(edit); state.characterManager?.bind(card, item);
      }
      if (scene) {
        card.oncontextmenu = event => { select(); sceneMenu(event, scene); };
        const edit = document.createElement('button'); edit.className = 'library-edit';
        edit.textContent = '✎'; edit.title = 'Настройки сцены';
        edit.onclick = () => libraryAction({ dataset: { action: 'edit-scene', id: item.id } });
        footer.appendChild(edit);
      }
      card.append(art, footer); grid.appendChild(card);
      const preview = item.previewAsset || item;
      if (!state.view.is2d || preview.kind === 'image' || preview.mediaType === 'image' || item.config?.perspective === '2d') attachPreview(art, preview, isCurrent);
    }
  }
  return { render };
}
