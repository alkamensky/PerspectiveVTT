import { getAsset, listAssets, putAsset } from '../storage.js';
import { characterCards, characterDescriptor, syncCharacterInstances } from '../core/characters.js';
import { html } from './dom.js';
import { attachPreview, renderModel } from './previews.js';
import { ASSET_MIME } from './assetDrag.js';

export function createCharacters({ state, persist, notify, refresh, importFile, openBaseEditor }) {
  let editor = null, editingId = null, importing = false;
  const cards = async () => characterCards(state.project, await listAssets('figure'));
  async function profile(id) {
    let value = state.project.characters?.find(p => p.id === id);
    if (!value) {
      value = (await cards()).find(p => p.id === id);
      if (!value) throw new Error('Персонаж не найден.');
      const { previewAsset, isCharacter, kind, ...record } = value;
      state.project.characters ||= []; state.project.characters.push(record); value = record;
    }
    return value;
  }
  async function changed(value) {
    const selected = state.view.selectedId;
    const affected = syncCharacterInstances(state.project, value);
    for (const figure of state.active.figures) if (affected.includes(figure.id)) await state.view.addItem(figure);
    if (selected && state.view.entries.has(selected)) state.view.select(selected);
    persist(); await refresh();
    if (editingId === value.id) await show(value.id);
  }
  async function portrait(value) {
    if (!value.modelAssetId) return;
    const image = await renderModel({ id: value.modelAssetId, portrait: true, modelSize: value.modelSize, base: null });
    if (!image) throw new Error('Снимок модели недоступен.');
    const blob = await (await fetch(image)).blob();
    const asset = await putAsset(new File([blob], value.name + '-portrait.webp', { type: 'image/webp' }), 'figure', { mediaType: 'image' });
    value.sourceAssetIds = [...new Set([...(value.sourceAssetIds || []), value.tokenAssetId, asset.id].filter(Boolean))];
    value.tokenAssetId = asset.id; value.autoPortrait = true;
  }
  async function accept(asset, options = {}) {
    const value = options.characterId ? await profile(options.characterId) : state.project.characters?.find(p => p.id === asset.id) || { id: asset.id, name: asset.name.replace(/\.(glb|fbx|png|jpe?g|webp)$/i,''), createdAt: Date.now() };
    state.project.characters ||= []; if (!state.project.characters.some(p => p.id === value.id)) state.project.characters.push(value);
    if (!options.characterId && options.name) value.name = options.name;
    value.sourceAssetIds = [...new Set([...(value.sourceAssetIds || []), value.tokenAssetId, value.modelAssetId, asset.id].filter(Boolean))];
    if (asset.mediaType === 'image') { value.tokenAssetId = asset.id; value.autoPortrait = false; }
    else {
      value.modelAssetId = asset.id; value.modelSize = asset.modelSize || value.modelSize; value.base = asset.base || value.base;
      if (!value.tokenAssetId || value.autoPortrait) { try { await portrait(value); } catch (error) { notify('Модель добавлена. Снимок для 2D: ' + error.message, true); } }
    }
    asset.characterId = value.id; await changed(value); return value;
  }
  async function attach(id, files, slot = null) {
    if (importing) return;
    importing = true;
    try {
      const candidates = [...files].filter(f => /\.(glb|fbx|png|jpe?g|webp)$/i.test(f.name));
      const models = candidates.filter(f => /\.(glb|fbx)$/i.test(f.name));
      const images = candidates.filter(f => /\.(png|jpe?g|webp)$/i.test(f.name));
      if (models.length > 1 || images.length > 1 || !candidates.length) throw new Error('Выбери одну модель и/или один токен. Текстуры FBX добавляй через общий импорт.');
      if (slot === '2d' && models.length || slot === '3d' && images.length) throw new Error(slot === '2d' ? 'Для токена выбери PNG, JPG или WebP.' : 'Для модели выбери GLB или FBX.');
      for (const file of [...images, ...models]) if (!await importFile(file, 'figure', false, null, [...files], { characterId: id })) throw new Error('Не удалось добавить ' + file.name);
    } catch (error) { notify(error.message, true); }
    finally { importing = false; }
  }
  function bind(element, value) {
    element.dataset.characterId = value.id;
    element.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation(); element.classList.add('character-drop-ready');
    });
    element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) element.classList.remove('character-drop-ready'); });
    element.addEventListener('drop', event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault(); event.stopPropagation(); element.classList.remove('character-drop-ready'); attach(value.id, event.dataTransfer.files);
    });
  }
  async function show(id) {
    const modal = document.querySelector?.('#library-backdrop .library-modal'); if (!modal) return;
    if (!editor) { editor = document.createElement('aside'); editor.id = 'character-editor'; editor.className = 'character-editor'; modal.appendChild(editor); }
    const value = await profile(id); editingId = id; editor.hidden = false;
    editor.innerHTML = `<div class="popover-head"><strong>Персонаж</strong><button class="plain-icon" data-character-close aria-label="Закрыть свойства персонажа">×</button></div>
      <label>Название<input id="character-name" class="form-input" maxlength="100" value="${html(value.name)}"></label>
      <div class="character-slots">${['2d','3d'].map(slot => `<div><button type="button" class="character-slot" data-character-slot="${slot}"><span>${slot === '2d' ? '2D-токен' : '3D-модель'}</span><span class="character-slot-action">${value[slot === '2d' ? 'tokenAssetId' : 'modelAssetId'] ? 'Заменить' : 'Добавить'}</span></button><input type="file" hidden data-character-file="${slot}" accept="${slot === '2d' ? '.png,.jpg,.jpeg,.webp' : '.glb,.fbx'}"></div>`).join('')}</div>
      <label>Кадрирование токена<select id="character-fit" class="form-input"><option value="contain">Вписать целиком</option><option value="cover">Заполнить квадрат</option></select></label>
      <label>Высота при добавлении, клеток<input id="character-height" class="form-input" type="number" min="0.1" max="50" step="any" value="${value.modelSize?.value || 1.55}"></label>
      <button type="button" id="character-base" class="secondary" ${value.modelAssetId ? '' : 'disabled'}>Подставка…</button>
      <button type="button" id="character-portrait" class="secondary" ${value.modelAssetId ? '' : 'disabled'}>Снимок модели для 2D</button>`;
    editor.querySelector('[data-character-close]').onclick = () => { editingId = null; editor.hidden = true; };
    editor.querySelector('#character-fit').value = value.tokenFit || 'contain';
    editor.querySelector('#character-name').onchange = async event => { value.name = event.target.value.trim() || value.name; await changed(value); };
    editor.querySelector('#character-fit').onchange = async event => { value.tokenFit = event.target.value; await changed(value); };
    editor.querySelector('#character-height').onchange = async event => { value.modelSize = { axis: 'height', value: Math.min(50, Math.max(.1, Number(event.target.value) || 1.55)) }; await changed(value); };
    editor.querySelector('#character-base').onclick = () => openBaseEditor(value.base, async base => { value.base = base; await changed(value); }, { kind: 'glb', assetId: value.modelAssetId, name: value.name, modelSize: value.modelSize });
    editor.querySelector('#character-portrait').onclick = async () => { try { await portrait(value); await changed(value); } catch (error) { notify(error.message, true); } };
    for (const slot of ['2d','3d']) {
      const button = editor.querySelector(`[data-character-slot="${slot}"]`), input = editor.querySelector(`[data-character-file="${slot}"]`);
      button.onclick = () => input.click(); input.onchange = () => attach(id, input.files, slot);
      button.ondragover = event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); button.classList.add('character-drop-ready'); } };
      button.ondragleave = () => button.classList.remove('character-drop-ready');
      button.ondrop = event => { event.preventDefault(); event.stopPropagation(); button.classList.remove('character-drop-ready'); attach(id, event.dataTransfer.files, slot); };
      const assetId = value[slot === '2d' ? 'tokenAssetId' : 'modelAssetId'];
      if (assetId) attachPreview(button, slot === '2d' ? { id: assetId, mediaType: 'image' } : { id: assetId, modelSize: value.modelSize, base: value.base }, () => editingId === id && button.isConnected);
    }
  }
  function close() { editingId = null; if (editor) editor.hidden = true; }
  document.addEventListener('keydown', event => {
    if (editingId && event.key === 'Escape' && !document.getElementById('library-backdrop').hidden && document.getElementById('base-editor-backdrop').hidden) { event.preventDefault(); event.stopPropagation(); close(); }
  }, true);
  return { accept, bind, show, cards, profile, close };
}
