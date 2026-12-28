import { $, CATEGORIES } from './dom.js';
import { isModelFile, isMapImage } from '../importers/models.js';
import { normalizeBase } from '../core/bases.js';
import { normalizeModelSize } from '../core/modelSize.js';
import { createImportPreview } from './importPreview.js';
import { readScenePackage } from '../scenes/archive.js';

export function createAssetAdd({ state, sceneForm, saveSceneForm, importFile, notify, refreshCameraBlock, renderLibrary, libraryAction, openBaseEditor }) {
  let pending = [];
  let busy = false;
  let editing = false;
  let manifest = null, checking = false, importError = '';
  let baseDraft = normalizeBase();
  let previewFile = null;
  let pendingCharacterId = null;
  const preview = createImportPreview();
  function modelSize() { return normalizeModelSize({ axis: $('asset-size-axis')?.value, value: $('asset-model-size')?.value }); }
  function renderPreview() {
    if (state.libraryCategory === 'scenes') {
      preview.dispose(); $('model-import-preview').hidden = true;
      const form = $('asset-add-settings').querySelector?.('form');
      if (form) {
        const select = form.elements.perspective;
        const packaged = select.value === 'package';
        form.dataset.perspective = select.value;
        const button = form.querySelector('[type=submit]');
        $('asset-batch-input').accept = packaged ? '.zip' : '.glb,.fbx,.png,.jpg,.jpeg,.webp,.bmp,.tga' + (editing ? '' : ',.zip');
        $('asset-file-formats').textContent = packaged ? 'ZIP · Scene SDK 1' : 'PNG · JPG · WebP · GLB · FBX' + (editing ? '' : ' · ZIP');
        select.disabled = (editing && state.active.config.perspective === 'package') || !!manifest || checking || !!importError;
        for (const control of form.querySelectorAll('input[type=number]')) control.disabled = packaged;
        button.disabled = checking || !!importError || (packaged && !manifest && !editing);
        button.textContent = checking ? 'Проверка ZIP…' : editing ? 'Сохранить параметры' : packaged ? 'Добавить сцену' : '＋ Создать сцену';
        $('asset-drop-title').textContent = packaged ? 'Выбрать ZIP сцены' : editing ? 'Выбрать карту' : 'Добавить карту или ZIP сцены';
        $('asset-upload-hint').textContent = packaged ? 'Один архив до 64 МБ. Сцена работает без сервера разработки Vite.' : editing ? 'Выбери карту. Для FBX добавь текстуры вместе с моделью.' : 'Можно начать с пустого поля. Для готовой игровой сцены перетащи ZIP из папки dist.';
        if (packaged) {
          $('package-info').classList.toggle('package-error', !!importError);
          $('package-title').textContent = manifest ? 'Игровая ' + manifest.dimension.toUpperCase() + ' · SDK 1' : editing ? 'Игровая ' + state.active.config.dimension.toUpperCase() : 'Готовая сцена';
          $('package-info').textContent = importError || (checking ? 'Проверяю содержимое…' : manifest ? 'Архив проверен. ' + manifest.entry + (editing ? ' заменит прежнюю сборку. Состояние сохранится.' : ' запустится при открытии сцены.') : editing ? 'Загрузи новый ZIP, чтобы обновить сцену с сохранением состояния.' : 'Выбери ZIP из dist. Вид сцены определится по scene.json.');
        }
      }
      return;
    }
    const models = pending.filter(isModelFile);
    if (state.libraryCategory === 'characters') $('asset-upload-hint').textContent = models.length === 1 && pending.filter(isMapImage).length === 1 && !pending.some(f => /\.fbx$/i.test(f.name))
      ? 'Изображение и модель будут одной карточкой персонажа: 2D-токен и 3D-модель.'
      : 'Добавь изображение, модель или оба файла вместе. Второе представление можно перетащить на готовую карточку.';
    if (!models.includes(previewFile)) previewFile = models[0];
    preview.show(previewFile, pending, modelSize(), $('asset-make-base')?.checked ? baseDraft : null);
    $('asset-upload-area').classList.toggle('has-model-preview', !!previewFile);
    const miniatures = state.libraryCategory !== 'maps';
    const imagesOnly = pending.length > 0 && pending.every(isMapImage);
    const modelControlsHidden = imagesOnly || !miniatures;
    for (const id of ['asset-model-sizing', 'asset-make-base', 'asset-base-editor']) {
      const control = $(id); if (control) control.hidden = modelControlsHidden;
    }
    if ($('asset-model-sizing')) $('asset-model-sizing').disabled = modelControlsHidden;
    const baseLabel = $('asset-make-base')?.closest?.('label');
    if (baseLabel) baseLabel.hidden = modelControlsHidden;
  }

  function closeAdd() {
    if (busy) return;
    $('asset-add-backdrop').hidden = true;
    $('library-backdrop').hidden = false;
    pending = [];
    manifest = null; checking = false; importError = '';
    preview.dispose(); $('model-import-preview').hidden = true;
    refreshCameraBlock();
    renderLibrary();
  }

  function showAdd(mode = 'new') {
    if (busy) return;
    editing = mode === 'edit'; pending = []; pendingCharacterId = null;
    manifest = null; checking = false; importError = '';
    baseDraft = normalizeBase();
    previewFile = null; preview.dispose(); $('model-import-preview').hidden = true;
    const category = state.libraryCategory;
    $('asset-batch-input').accept = '.glb,.fbx,.png,.jpg,.jpeg,.webp,.bmp,.tga';
    $('asset-file-formats').textContent = 'PNG · JPG · WebP · GLB · FBX';
    $('library-backdrop').hidden = true;
    $('asset-add-backdrop').hidden = false;
    $('asset-add-title').textContent = editing ? 'Настройки сцены' : CATEGORIES[category].title;
    $('asset-drop-title').textContent = category === 'scenes' ? 'Создать сцену с картой' : 'Добавить материалы';
    $('asset-upload-hint').textContent = category === 'scenes'
      ? 'Можно выбрать одну карту или создать пустую сцену. Для FBX добавь файлы текстур вместе с моделью.'
      : 'PNG, JPG и WebP — токены или карты, GLB и FBX — модели. Текстуры FBX добавляй вместе с моделью.';
    $('asset-add-settings').innerHTML = category === 'scenes' ? sceneForm(editing ? 'edit' : 'new') : `
      <form id="add-assets-form"><h3>Новые материалы</h3>
      <label>Название <input name="name" id="asset-import-name" class="form-input" placeholder="Из имени файла" maxlength="100" /></label>

      <fieldset id="asset-model-sizing" class="model-size-settings"><legend>Размер миниатюры на поле</legend><label>Измерение<select name="sizeAxis" id="asset-size-axis" class="form-input"><option value="height">Высота</option><option value="width">Ширина</option><option value="depth">Глубина</option></select></label><label>Размер в клетках<input name="modelSize" id="asset-model-size" class="form-input" type="number" min="0.1" max="50" step="0.01" value="1.55" required /></label><p>1 — одна единица поля, 3 — три. Пропорции сохраняются; размер подставки задаётся отдельно. Для группы файлов размер применяется к каждой модели.</p></fieldset>
      <label class="inline-check"><input name="base" id="asset-make-base" type="checkbox" /> Сделать подставку для миниатюры</label><button type="button" id="asset-base-editor" class="secondary">Продвинутый редактор подставки…</button>
      <button type="submit" class="library-accent asset-create">Добавить в библиотеку</button></form>`;
    renderPending(); refreshCameraBlock();
  }

  async function stageFiles(files) {
    if (busy) return;
    if (state.libraryCategory === 'scenes') {
      const form = $('asset-add-settings').querySelector('form');
      const file = [...files].find(item => /\.zip$/i.test(item.name));
      if (file) {
        if (files.length !== 1 || (editing && state.active.config.perspective !== 'package')) {
          notify('Добавь ZIP отдельно как новую игровую сцену.', true); return;
        }
        const batch = pending = [file];
        form.elements.perspective.value = 'package';
        manifest = null; checking = true; importError = ''; renderPending();
        try {
          const pkg = await readScenePackage(file);
          if (batch !== pending) return;
          manifest = pkg.manifest;
          if (!editing) form.elements.namedItem('name').value = manifest.title;
        } catch (e) {
          if (batch !== pending) return;
          importError = e.message;
        }
        checking = false; renderPending(); return;
      }
      if (form.elements.perspective.value === 'package' || manifest || importError) {
        notify('Для игровой сцены нужен собранный ZIP.', true); return;
      }
    }
    const accepted = [...files].filter(file => isModelFile(file) || isMapImage(file) || /\.(tga|bmp)$/i.test(file.name));
    if (accepted.length !== files.length) notify('Поддерживаются GLB, FBX, PNG, JPG, WebP и текстуры FBX (BMP/TGA).', true);
    for (const file of accepted) {
      const previous = pending.findIndex(item => item.name === file.name);
      if (previous < 0) pending.push(file); else pending[previous] = file;
    }
    renderPending();
  }

  function renderPending() {
    const list = $('asset-pending');
    list.replaceChildren();
    for (const file of pending) {
      const row = document.createElement('div'); row.className = 'pending-file';
      const name = document.createElement(isModelFile(file) ? 'button' : 'span'); name.textContent = file.name;
      if (isModelFile(file)) { name.type = 'button'; name.className = 'pending-preview-name'; name.title = 'Показать в 3D'; name.onclick = () => { previewFile = file; renderPreview(); }; }
      const size = document.createElement('small');
      size.textContent = file.size < 1024 * 1024 ? `${Math.ceil(file.size / 1024)} КБ` : `${(file.size / 1024 / 1024).toFixed(1)} МБ`;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.title = 'Убрать файл';
      remove.disabled = busy;
      remove.onclick = () => {
        if (busy) return;
        pending = pending.filter(item => item !== file);
        manifest = null; checking = false; importError = ''; renderPending();
      };
      row.append(name, size, remove); list.appendChild(row);
    }
    renderPreview();
  }

  async function submit(form) {
    if (busy || checking || importError) return;
    const hasFbx = pending.some(file => /\.fbx$/i.test(file.name));
    const primary = pending.filter(file => isModelFile(file) || (!hasFbx && isMapImage(file)));
    if (state.libraryCategory === 'scenes' && primary.length > 1) { notify('Для сцены выбери одну карту. Файлы текстур FBX можно оставить.', true); return; }
    if (state.libraryCategory !== 'scenes' && !primary.length) { notify('Выбери хотя бы одну модель или изображение.', true); return; }
    busy = true;
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Добавление…'; }
    try {
      if (state.libraryCategory === 'scenes') {
        if (form.elements.perspective.value === 'package' && pending.length && !manifest) { notify('Выбери ZIP вместо карты.', true); return; }
        if (!await saveSceneForm(form, editing, manifest ? pending[0] : primary[0], pending, manifest)) return;
      } else {
        const data = new FormData(form);
        const category = state.libraryCategory;
        const failures = [];
        const paired = category === 'characters' && !hasFbx && primary.filter(isModelFile).length === 1 && primary.filter(isMapImage).length === 1;
        const ordered = paired ? [...primary].sort((a,b) => Number(isModelFile(a)) - Number(isModelFile(b))) : primary;
        for (let file of ordered) {
          const original = file;
          const customName = String(data.get('name') || '').trim();
          if ((primary.length === 1 || paired) && customName) file = new File([file], customName + '.' + file.name.split('.').pop(), { type: file.type });
          const kind = category === 'maps' ? (isMapImage(file) ? 'image' : 'map') : category === 'props' ? 'prop' : 'figure';
          const asset = await importFile(file, kind, false, null, pending, { base: data.has('base') ? baseDraft : null, modelSize: modelSize(), ...(category === 'characters' && pendingCharacterId ? { characterId: pendingCharacterId } : {}) });
          if (!asset) failures.push(original);
          else if (paired) pendingCharacterId = asset.characterId;
        }
        if (failures.length) { pending = [...failures, ...pending.filter(file => !primary.includes(file))]; renderPending(); return; }
        state.libraryCategory = category;
      }
      busy = false; closeAdd();
    } catch (error) { notify('Не удалось добавить материалы: ' + error.message, true); }
    finally {
      busy = false;
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = editing ? 'Сохранить' : 'Добавить'; }
    }
  }

  function install() {
    $('library-add').onclick = () => showAdd();
    $('asset-add-back').onclick = $('asset-add-close').onclick = closeAdd;
    $('asset-drop-zone').onclick = () => $('asset-batch-input').click();
    $('asset-batch-input').onchange = event => { stageFiles(event.target.files); event.target.value = ''; };
    $('asset-add-settings').addEventListener('submit', event => { event.preventDefault(); submit(event.target); });
    $('asset-add-settings').addEventListener('input', () => renderPreview());
    $('asset-add-settings').addEventListener('change', () => renderPreview());
    $('asset-add-settings').addEventListener('click', async event => {
      if (event.target.closest('#asset-base-editor')) {
        const file = pending.find(isModelFile);
        openBaseEditor(baseDraft, base => { baseDraft = base; $('asset-make-base').checked = true; renderPreview(); }, file ? { kind: 'glb', sourceFile: file, companions: [...pending], name: file.name, modelSize: modelSize() } : null);
        return;
      }
      const button = event.target.closest('[data-action="delete-scene"]');
      if (button && !busy && !button.disabled && await libraryAction(button)) closeAdd();
    });
    const browser = $('library-backdrop');
    browser.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); $('library-add').classList.add('is-drop-ready');
    });
    browser.addEventListener('dragleave', event => {
      if (!browser.contains(event.relatedTarget)) $('library-add').classList.remove('is-drop-ready');
    });
    browser.addEventListener('drop', event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault(); event.stopPropagation(); $('library-add').classList.remove('is-drop-ready');
      showAdd(); stageFiles(event.dataTransfer.files);
    });
    const area = $('asset-upload-area');
    area.addEventListener('dragover', event => { event.preventDefault(); area.classList.add('is-dragover'); });
    area.addEventListener('dragleave', event => { if (!area.contains(event.relatedTarget)) area.classList.remove('is-dragover'); });
    area.addEventListener('drop', event => { event.preventDefault(); event.stopPropagation(); area.classList.remove('is-dragover'); stageFiles(event.dataTransfer.files); });
  }
  return { showAdd, closeAdd, stageFiles, submit, install };
}
