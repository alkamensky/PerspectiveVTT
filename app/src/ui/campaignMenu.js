const api = window.perspectiveDesktop?.campaigns;
const $ = id => document.getElementById(id);
const list = $('campaign-list'), modal = $('campaign-dialog');
const openedFormat = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
let records = [], editing = null, busy = false, returnFocus;
const mark = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="m16 4 13 9-13 9L3 13Z"/><path d="m3 19 13 9 13-9M16 4v18"/></svg>';
const pencil = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15Z"/></svg>';
function errorAt(id, message = '') { $(id).textContent = message; $(id).hidden = !message; }
function setBusy(value) {
  busy = value;
  for (const button of document.querySelectorAll('button')) button.disabled = value || button.dataset.unavailable === 'true';
  $('campaign-name').disabled = value; $('campaign-system').disabled = value;
}
function sceneCount(count) { const n = count % 100, last = count % 10; return `${count} ${n > 10 && n < 20 ? 'сцен' : last === 1 ? 'сцена' : last > 1 && last < 5 ? 'сцены' : 'сцен'}`; }
function openForm(record, trigger) {
  editing = record?.id || null; returnFocus = trigger;
  $('campaign-form-title').textContent = editing ? 'Настройки кампании' : 'Новая кампания';
  $('campaign-submit').textContent = editing ? 'Сохранить' : 'Создать и открыть';
  $('campaign-name').value = record?.name || '';
  $('campaign-system').value = record?.systemLabel || '';
  errorAt('campaign-form-error'); modal.showModal(); $('campaign-name').focus();
}
async function refresh() {
  records = await api.list();
  records.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.createdAt || 0) - (a.createdAt || 0));
  list.replaceChildren();
  for (const record of records) {
    const row = document.createElement('div'); row.className = 'campaign-row' + (record.available ? '' : ' unavailable'); row.dataset.campaign = record.id;
    const open = document.createElement('button'); open.className = 'campaign-open'; open.type = 'button';
    open.dataset.unavailable = String(!record.available); open.disabled = busy || !record.available;
    const icon = document.createElement('span'); icon.className = 'campaign-mark'; icon.innerHTML = mark;
    const copy = document.createElement('span'); copy.className = 'campaign-copy';
    const name = document.createElement('span'); name.className = 'campaign-name'; name.textContent = record.name;
    const meta = document.createElement('span'); meta.className = 'campaign-meta';
    meta.textContent = record.available ? [record.systemLabel || 'Базовый стол', sceneCount(record.sceneCount)].join(' · ') : record.error;
    const opened = document.createElement(record.lastOpenedAt ? 'time' : 'span'); opened.className = 'campaign-last-opened';
    if (record.lastOpenedAt) {
      opened.dateTime = new Date(record.lastOpenedAt).toISOString();
      opened.textContent = 'Последнее открытие: ' + openedFormat.format(new Date(record.lastOpenedAt));
    } else opened.textContent = 'Ещё не открывали';
    copy.append(name, meta, opened);
    const action = document.createElement('span'); action.className = 'campaign-action';
    const verb = document.createElement('span'); verb.textContent = record.lastOpenedAt ? 'Продолжить' : 'Открыть';
    const arrow = document.createElement('span'); arrow.className = 'campaign-arrow'; arrow.textContent = '→'; arrow.setAttribute('aria-hidden', 'true');
    action.append(verb, arrow); open.append(icon, copy, action);
    open.onclick = () => void openCampaign(record.id);
    const edit = document.createElement('button'); edit.className = 'campaign-edit'; edit.type = 'button'; edit.disabled = busy;
    edit.innerHTML = pencil; edit.title = 'Настройки кампании'; edit.setAttribute('aria-label', 'Настройки кампании «' + record.name + '»');
    edit.onclick = () => openForm(record, edit);
    row.append(open, edit); list.append(row);
  }
  $('campaign-loading').hidden = true; $('campaign-empty').hidden = records.length !== 0;
}
async function openCampaign(id) {
  if (busy) return;
  setBusy(true); errorAt('campaign-error');
  try { await api.open(id); }
  catch (error) { errorAt('campaign-error', error.message); }
  finally { setBusy(false); }
}
function closeForm() { if (!busy) { modal.close(); returnFocus?.focus(); } }
$('campaign-new').onclick = event => openForm(null, event.currentTarget);
$('campaign-cancel').onclick = $('campaign-cancel-x').onclick = closeForm;
modal.addEventListener('cancel', event => { event.preventDefault(); closeForm(); });
$('campaign-form').onsubmit = async event => {
  event.preventDefault(); if (busy) return;
  const input = { name: $('campaign-name').value.trim(), systemLabel: $('campaign-system').value.trim() };
  if (!input.name) { $('campaign-name').focus(); return; }
  setBusy(true); errorAt('campaign-form-error');
  let created;
  try {
    if (editing) await api.update(editing, input); else created = await api.create(input);
    modal.close(); await refresh();
    if (editing) list.querySelector(`[data-campaign="${editing}"] .campaign-edit`)?.focus();
  } catch (error) { errorAt(modal.open ? 'campaign-form-error' : 'campaign-error', error.message); }
  finally { setBusy(false); }
  if (created) await openCampaign(created.id);
};
$('campaign-import').onclick = async () => {
  if (busy) return;
  setBusy(true); errorAt('campaign-error');
  try { const added = await api.import(); await refresh(); if (added) list.querySelector(`[data-campaign="${added.id}"] .campaign-open`)?.focus(); }
  catch (error) { errorAt('campaign-error', error.message); }
  finally { setBusy(false); }
};
$('menu-quit').onclick = () => window.perspectiveDesktop.quit();
window.perspectiveDesktop?.onBeforeClose(async () => { if (busy) throw new Error('Дождись завершения операции с кампанией.'); });
window.perspectiveDesktop?.onCampaignsChanged(() => { void refresh().catch(error => errorAt('campaign-error', error.message)); });
if (api) { try { await refresh(); } catch (error) { $('campaign-loading').hidden = true; errorAt('campaign-error', error.message); } }
else { $('campaign-loading').hidden = true; errorAt('campaign-error', 'Открой PerspectiveVTT через приложение.'); setBusy(true); }
