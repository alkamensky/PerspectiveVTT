import { createExtensionHost } from '../extensions/host.js';
import { bundled, bundledManifest } from '../extensions/bundled.js';
import { fetchManifest, validateManifest, PERMISSIONS } from '../extensions/manifest.js';
import { canLoad } from '../extensions/policy.js';
import { listAssets } from '../storage.js';
import { ExtensionOverlays } from '../view/extensionOverlays.js';
import { createDisclosure } from './disclosure.js';
import { hudIcon } from './icons.js';

export function installExtensions({ state, commands, session, persist, notify, refresh, openScene, refreshCameraBlock }) {
  const $ = id => document.getElementById(id);
  const manager = $('extensions-backdrop'), list = $('extensions-list'), review = $('extensions-review');
  const panes = new Map(), actionSets = new Map();
  const signatures = new Map();
  const overlays = new ExtensionOverlays(state.view);
  let proposal = null, loading = false;
  function element(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; }
  function button(title, handler) { const b = element('button', title, 'secondary'); b.type = 'button'; b.onclick = () => Promise.resolve().then(handler).catch(error => notify(error.message, true)); return b; }
  const modals = new Set();
  function blocked() { state.extensionModal = !manager.hidden || modals.size > 0; refreshCameraBlock(); }
  const tooltip = $('extension-tooltip');
  let tooltipOwner = null;
  function hideTooltip() { tooltip.hidden = true; tooltipOwner?.removeAttribute('aria-describedby'); tooltipOwner = null; }
  function tooltipFor(button, label) {
    button.title = ''; button.setAttribute('aria-label', label);
    const show = () => {
      hideTooltip(); tooltipOwner = button;
      const rect = button.getBoundingClientRect();
      tooltip.textContent = label; tooltip.style.left = `${rect.right + 10}px`; tooltip.style.top = `${rect.top + rect.height / 2}px`; tooltip.hidden = false;
      button.setAttribute('aria-describedby', 'extension-tooltip');
    };
    button.addEventListener('pointerenter', show); button.addEventListener('focus', show);
    button.addEventListener('pointerleave', hideTooltip); button.addEventListener('blur', hideTooltip);
  }
  const menu = createDisclosure({ id: 'extensions', root: $('extensions-dock'), trigger: $('extensions-toggle'), panel: $('extensions-dropdown'),
    onChange: open => { state.extensionMenu = open; hideTooltip(); refreshCameraBlock(); } });
  tooltipFor($('open-extensions'), 'Управление расширениями');
  $('extensions-dropdown').addEventListener('scroll', hideTooltip);
  const host = createExtensionHost({ state, commands, session, persist, notify, refresh, openScene, listAssets, overlays,
    onStop: id => overlays.clear(id),
    onActions(record, actions) { actionSets.set(record.manifest.id, actions); renderActions(); },
    onResize(record, width, height) { const pane = panes.get(record.manifest.id)?.element; if (pane) { pane.style.width = `${width}px`; pane.style.height = `${height}px`; } },
  });
  function renderActions() {
    const target = $('extension-actions'); target.replaceChildren();
    for (const record of host.records()) {
      if (!record.enabled || !canLoad(record.manifest, session)) continue;
      for (const action of actionSets.get(record.manifest.id) || []) {
        if (action.target === 'selection' && !state.view.selectedId) continue;
        const b = button(action.title, () => host.action(record.manifest.id, action.id)); b.title = record.manifest.name; target.append(b);
      }
    }
    target.hidden = !target.children.length;
  }
  function removePane(id) { host.stop(id); panes.get(id)?.remove(); panes.delete(id); signatures.delete(id); actionSets.delete(id); renderActions(); }
  function mountBundled(id) {
    const controller = new AbortController();
    const { signal } = controller;
    function setModal(open) {
      if (open && !signal.aborted) modals.add(id);
      else modals.delete(id);
      blocked();
    }
    const ready = bundled.get(id).load().then(module => {
      if (!signal.aborted) return module.activate({ canvas: state.view.canvas, signal, setModal, notify });
    }).catch(error => {
      if (!signal.aborted) { removePane(id); notify('Модуль не запущен. ' + error.message, true); }
    });
    panes.set(id, {
      open: async () => (await ready)?.open(),
      remove() { controller.abort(); setModal(false); },
    });
  }
  function open(record) {
    if (!panes.has(record.manifest.id)) mount(record);
    menu.close(); manager.hidden = true; blocked();
    return panes.get(record.manifest.id)?.open();
  }
  function mount(record) {
    if (!record.enabled || !canLoad(record.manifest, session)) return;
    const normalized = validateManifest(record.manifest, record.manifest.manifestUrl);
    if (!Array.isArray(record.grants) || record.grants.some(p => !normalized.permissions.includes(p))) throw new Error('Некорректные разрешения сохранённого расширения.');
    record.manifest = normalized;
    signatures.set(record.manifest.id, JSON.stringify(record));
    if (bundled.has(normalized.id)) return mountBundled(normalized.id);
    const pane = element('section', '', 'extension-pane'); pane.hidden = true;
    const head = element('div', '', 'extension-pane-head'); head.append(element('strong', record.manifest.name), button('×', () => { pane.hidden = true; state.view.canvas.focus(); }));
    let drag = null;
    head.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const rect = pane.getBoundingClientRect(); drag = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      e.preventDefault(); head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', e => {
      if (!drag) return;
      pane.style.left = Math.max(0, Math.min(window.innerWidth - pane.offsetWidth, e.clientX - drag.x)) + 'px';
      pane.style.top = Math.max(0, Math.min(window.innerHeight - pane.offsetHeight, e.clientY - drag.y)) + 'px';
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) head.addEventListener(event, () => { drag = null; });
    pane.style.left = `${16 + panes.size % 8 * 22}px`; pane.style.top = `${164 + panes.size % 8 * 12}px`;
    pane.append(head); $('extension-panels').append(pane);
    panes.set(record.manifest.id, { element: pane, open() { pane.hidden = false; }, remove() { pane.remove(); } });
    host.mount(record, pane);
  }
  function launchers() {
    const toolbar = $('extension-launchers'); toolbar.replaceChildren(); hideTooltip();
    for (const record of host.records()) if (record.enabled && canLoad(record.manifest, session)) {
      const launcher = button('', () => open(record));
      launcher.className = 'extension-icon'; launcher.setAttribute('role', 'menuitem'); launcher.dataset.extensionId = record.manifest.id;
      const icon = record.manifest.icon || (record.manifest.id === 'org.hollowtable.initiative' ? 'initiative' : 'puzzle');
      launcher.innerHTML = hudIcon(icon); tooltipFor(launcher, record.manifest.name); toolbar.append(launcher);
    }
    toolbar.hidden = !toolbar.children.length;
    $('extensions-dock').hidden = session.role !== 'gm' && !toolbar.children.length;
    if ($('extensions-dock').hidden) menu.close();
  }
  function render() {
    list.replaceChildren();
    const records = host.records().filter(r => canLoad(r.manifest, session));
    if (session.role === 'gm') for (const [id, module] of bundled) {
      if (records.some(record => record.manifest.id === id)) continue;
      const row = element('article', '', 'extension-row');
      row.append(element('strong', module.name + ' · Встроенный модуль'), element('p', module.description),
        button('Подключить «' + module.name + '» для всех', () => {
          const record = host.install(bundledManifest(id), []);
          mount(record); render();
        }));
      list.append(row);
    }
    for (const record of records) {
      const row = element('article', '', 'extension-row');
      row.append(element('strong', `${record.manifest.name} · ${record.manifest.version}`), element('p', record.manifest.description), element('small', `${record.manifest.audience === 'gm' ? 'Только ГМ' : 'Для всех'} · ${record.enabled ? 'Включено' : 'Отключено'}`));
      const controls = element('div', '', 'extension-row-controls');
      if (record.enabled) controls.append(button('Открыть', () => open(record)));
      if (session.role === 'gm') {
        controls.append(button(record.enabled ? 'Отключить' : 'Включить', () => { removePane(record.manifest.id); host.enable(record.manifest.id, !record.enabled); if (record.enabled) mount(record); render(); }));
        if (!bundled.has(record.manifest.id)) controls.append(button('Проверить обновление', () => inspect(record.manifest.manifestUrl)));
        controls.append(button('Удалить', () => { removePane(record.manifest.id); host.remove(record.manifest.id); render(); }));
      }
      row.append(controls); list.append(row);
    }
    $('extension-install-form').hidden = session.role !== 'gm'; launchers();
  }
  async function inspect(url) {
    if (session.role !== 'gm' || loading) return;
    loading = true; proposal = null; review.replaceChildren(); $('extension-status').textContent = 'Читаю манифест…';
    try {
      const manifest = await fetchManifest(url); proposal = manifest;
      review.append(element('h3', `${manifest.name} · ${manifest.version}`), element('p', manifest.description), element('p', `Автор: ${manifest.author || 'не указан'} · ${manifest.audience === 'gm' ? 'Только ГМ' : 'Для всех'}`), element('small', new URL(manifest.entry).origin));
      const grants = new Set();
      for (const permission of manifest.permissions) {
        const label = element('label', '', 'extension-permission'); const input = element('input'); input.type = 'checkbox'; input.checked = true; grants.add(permission);
        input.onchange = () => input.checked ? grants.add(permission) : grants.delete(permission);
        label.append(input, element('span', PERMISSIONS[permission])); review.append(label);
      }
      review.append(element('p', 'Код работает с указанного сайта и может обращаться к интернету. Выдавай доступ только доверенным авторам. Обновление сайта может изменить код дополнения.'),
        button('Подключить с выбранными разрешениями', () => {
          if (proposal !== manifest) return;
          // Check ID/source collisions before stopping an existing extension.
          const record = host.install(manifest, [...grants]); removePane(manifest.id); mount(record); proposal = null; review.replaceChildren(); render();
          $('extension-status').textContent = 'Подключено. Открой расширение из списка.';
        }));
      $('extension-status').textContent = 'Проверь расширение и его доступ.';
    } catch (error) { $('extension-status').textContent = `Не удалось загрузить: ${error.message} Проверь URL и CORS на хостинге.`; }
    finally { loading = false; }
  }
  $('open-extensions').onclick = () => { menu.close(); manager.hidden = false; render(); blocked(); };
  $('close-extensions').onclick = () => { manager.hidden = true; blocked(); };
  manager.addEventListener('click', e => { if (e.target === manager) { manager.hidden = true; blocked(); } });
  $('extension-install-form').onsubmit = e => { e.preventDefault(); inspect($('extension-url').value.trim()); };
  $('extension-example').onclick = () => inspect(new URL('./examples/extensions/initiative/manifest.json', window.location.href).href);
  const escape = e => { if (e.key === 'Escape' && !manager.hidden) { e.preventDefault(); manager.hidden = true; blocked(); } };
  window.addEventListener('keydown', escape);
  for (const record of host.records()) { try { mount(record); } catch (error) { notify(`Расширение не запущено: ${error.message}`, true); } }
  launchers();
  return {
    changed(method) { if (method === 'openScene') overlays.dispose(); host.emit('scene.change'); host.emit('figures.change'); },
    selectionChanged() { host.emit('selection.change'); renderActions(); },
    cameraChanged() { host.emit('camera.change'); }, host,
    sync() {
      const records = host.records();
      for (const id of [...panes.keys()]) if (!records.some(r => r.manifest.id === id && r.enabled && canLoad(r.manifest, session))) removePane(id);
      for (const record of records) if (record.enabled && canLoad(record.manifest, session) && signatures.get(record.manifest.id) !== JSON.stringify(record)) {
        removePane(record.manifest.id); try { mount(record); } catch (error) { notify(error.message, true); }
      }
      launchers();
    },
    dispose() { menu.dispose(); hideTooltip(); host.dispose(); overlays.dispose(); for (const id of [...panes.keys()]) removePane(id); window.removeEventListener('keydown', escape); },
  };
}
