import { RoomConnection, roomRequest } from '../network/client.js';
import { roomJSON } from '../network/room-http.js';
import { createRoomReconciler } from '../network/reconcile.js';
import { assetReferences, clone } from '../network/protocol.js';
import { getAsset, listAssets } from '../storage.js';
import { deliverMap, deliverModel, savedModel } from '../network/model-delivery.js';
import { SESSION_KEY, OWNER_SESSION_KEY } from '../network/bootstrap.js';
import { serverOrigin, invitationURL } from '../network/invitations.js';
import { inviteMethods } from './invite-methods.js';

// The room accepts two uploads. Re-read active references whenever a slot
// opens, so a scene change during a large upload cannot lose the next batch.
export async function uploadSceneAssets(connection, uploaded, upload, reportError) {
  const attempted = new Set();
  async function worker() {
    while (connection.connected) {
      const refs = assetReferences(connection.canonical, true);
      const available = new Set(connection.catalog.filter(a => a.delivery !== 'legacy').map(a => a.id));
      const id = [...refs].find(ref => !attempted.has(ref) && !uploaded.has(ref) && !available.has(ref));
      if (!id) return;
      attempted.add(id);
      try { await upload(id); if (connection.connected) uploaded.add(id); }
      catch (error) {
        if (connection.connected && assetReferences(connection.canonical, true).has(id)) reportError(error);
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

export function installMultiplayer({ state, session, room, notify, persist, flush, refresh, refreshCameraBlock, extensions }) {
  const $ = id => document.getElementById(id);
  let current = null, setup, uploading = null;
  let manualURL = '';
  try {
    const savedManualURL = localStorage.getItem('hollowtable-public-url-v2') || '';
    try { manualURL = savedManualURL ? serverOrigin(savedManualURL) : ''; } catch {}
    $('network-public-url').value = savedManualURL || localStorage.getItem('hollowtable-public-url-v1') || '';
  } catch {}
  const uploaded = new Set();
  const methods = inviteMethods({ getSetup: () => setup, loadSetup, refresh: displayHosting, connected: () => !!current });
  const reconciler = createRoomReconciler({ state, refresh, persist, refreshCameraBlock, notify, extensions });
  function block() { state.networkModal = !$('network-backdrop').hidden; refreshCameraBlock(); }
  function text(message) { $('network-status').textContent = message; }
  function localHosting() { return !room && (current ? current.base === setup?.url : $('network-mode').value !== 'remote'); }
  function updateInvitations() {
    if (!current) return;
    const local = localHosting(), network = setup?.hosting;
    if (local && methods.method() !== 'direct') {
      $('network-invite').value = invitationURL(methods.updateInvite(current), current.id, current.inviteToken);
      return;
    }
    $('network-invite').placeholder = 'Интернет-адрес пока не получен';
    const internet = local ? manualURL || $('network-internet-address').value || network?.publicURL : current.publicURL || current.base;
    const lan = local ? $('network-lan-address').value || network?.lanURLs[0] : '';
    $('network-invite').value = invitationURL(internet, current.id, current.inviteToken);
    $('network-invite-label').textContent = manualURL && local ? 'Приглашение · указанный тобой адрес' : 'Приглашение через интернет';
    $('network-reachability').textContent = internet ? 'Адрес подготовлен. Подключение из сети игрока ещё не проверено.' : 'Интернет-адрес не получен. Локальное приглашение доступно отдельно и подходит только для одной сети.';
    const external = local ? network?.externalCheck : null;
    const checked = external?.results?.find(result => result.url === internet);
    const checkMessages = {
      confirmed: 'Сервер PerspectiveVTT ответил на внешнюю проверку.',
      blocked: 'Внешний адрес найден, но проверка извне не смогла подключиться к игровому порту. VPN может показывать адрес своего сервера; также возможны CGNAT или закрытый входящий доступ.',
      'different-service': 'Адрес отвечает, но ваш PerspectiveVTT не подтвердил проверку. Ссылка может вести на другой сервер или прокси.',
      unknown: 'Адрес получен, но внешняя проверка не завершилась. Приглашение можно передать игроку для проверки.',
    };
    if (checked) $('network-reachability').textContent = checkMessages[checked.status] || $('network-reachability').textContent;
    else if (!internet && external?.message) $('network-reachability').textContent = external.message;
    $('network-reachability').dataset.status = checked?.status || 'not-tested';
    $('network-copy-invite').textContent = ['blocked', 'different-service'].includes(checked?.status) ? 'Копировать ссылку для проверки' : 'Копировать приглашение';
    if (local && network?.firewall?.status === 'unconfirmed') $('network-reachability').textContent += ' ' + network.firewall.message;
    $('network-copy-invite').disabled = !$('network-invite').value;
    $('network-lan-row').hidden = !local || !network?.lanURLs.length;
    $('network-lan-invite').value = invitationURL(lan, current.id, current.inviteToken);
    // Persist the effective invitation address so returning to a room preserves it.
    current.publicURL = internet || lan || '';
    try {
      for (const [storage, key] of [[sessionStorage, SESSION_KEY], [localStorage, OWNER_SESSION_KEY]]) {
        const saved = JSON.parse(storage.getItem(key) || 'null');
        if (saved?.id === current.id && current.session.role === 'gm') storage.setItem(key, JSON.stringify({ ...saved, publicURL: current.publicURL }));
      }
    } catch {}
  }
  function displayHosting() {
    methods.render();
    if (room) $('network-advanced').hidden = true;
    $('network-hosting').hidden = !localHosting();
    const previous = $('network-lan-address').value;
    $('network-lan-address').replaceChildren(...(setup?.hosting?.lanURLs || []).map(url => {
      const address = new URL(url).hostname;
      const name = setup.hosting.diagnostics?.interfaces?.find(item => item.address === address)?.name;
      return new Option(name ? `${name} · ${url}` : url, url);
    }));
    if (setup?.hosting?.lanURLs.includes(previous)) $('network-lan-address').value = previous;
    else if (setup?.hosting?.zeroTierURLs?.length) $('network-lan-address').value = setup.hosting.zeroTierURLs[0];
    const selectedInternet = $('network-internet-address').value;
    const internetURLs = setup?.hosting?.internetURLs || (setup?.hosting?.publicURL ? [setup.hosting.publicURL] : []);
    $('network-internet-address').replaceChildren(...internetURLs.map(url => new Option(url, url)));
    const confirmedURL = setup?.hosting?.externalCheck?.results?.find(result => result.status === 'confirmed')?.url;
    if (confirmedURL && internetURLs.includes(confirmedURL)) $('network-internet-address').value = confirmedURL;
    else if (internetURLs.includes(selectedInternet)) $('network-internet-address').value = selectedInternet;
    $('network-internet-address-row').hidden = !localHosting() || internetURLs.length < 2 || !!manualURL;
    $('network-auto-address').hidden = !manualURL;
    $('network-hosting-status').textContent = manualURL ? 'Используется твой внешний адрес. Доступность из интернета не проверена.' : setup?.hosting?.message || 'Локальный сервер партии недоступен. Перезапусти PerspectiveVTT.';
    updateInvitations();
  }
  async function loadSetup(path = '/api/multiplayer/setup', method = 'GET', body) {
    const response = await fetch(path, { method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Не удалось настроить подключение.');
    if (data.setupVersion !== 5) throw new Error('Код игры обновлён, но запущен старый процесс сервера. Закрой прежнее окно запуска PerspectiveVTT и запусти игру заново.');
    setup = data; displayHosting();
  }
  function modelSummary(connection) {
    const refs = assetReferences(connection.canonical, true);
    const files = connection.catalog.filter(a => refs.has(a.id) && a.delivery);
    const summary = $('network-model-size');
    summary.hidden = !files.length;
    if (!files.length) return;
    const mib = bytes => (bytes / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
    const ready = files.filter(a => a.delivery !== 'legacy');
    const source = ready.reduce((sum, a) => sum + a.sourceSize, 0), size = ready.reduce((sum, a) => sum + a.size, 0);
    const skipped = files.filter(a => a.delivery === 'placeholder');
    summary.dataset.warning = String(skipped.length > 0);
    const lines = [];
    if (ready.length) lines.push(`3D-модели · ${ready.length} шт. · ${source === size ? '' : mib(source) + ' → '}${mib(size)} МиБ до сетевого сжатия`);
    if (ready.length < files.length) lines.push('Ожидаем копии из библиотеки ГМа');
    if (skipped.length) lines.push('Превышен лимит, показана замена или поле без карты — ' + skipped.map(a => a.name).join(', '));
    summary.textContent = lines.join('. ');
  }
  function display(connection) {
    state.packages?.sync();
    modelSummary(connection);
    state.occupiedAvatars = new Set(connection.members.filter(m => m.id !== session.playerId && m.avatarId).map(m => m.avatarId));
    if (state.view.isGame) state.view.callbacks.onCameraState?.(state.view.cameraInfo());
    state.networkBlocked = !connection.connected; refreshCameraBlock();
    $('network-indicator').textContent = connection.message || 'Подключение…';
    $('save-status').textContent = connection.connected ? '● Сетевая партия' : '○ Нет связи с комнатой';
    $('network-members').replaceChildren(...(connection.members || []).map(m => { const e = document.createElement('div'); e.textContent = `${m.role === 'gm' ? '◆ ГМ' : '● Игрок'} · ${m.name}`; return e; }));
    if (!uploading) text(connection.message || 'Подключение…');
    if (session.role === 'gm' && !room) uploadMaterials();
  }
  async function uploadMaterials() {
    if (!current?.connected || uploading === current || current.session.role !== 'gm' || room) return;
    const connection = uploading = current;
    let failure, library;
    try {
      await uploadSceneAssets(connection, uploaded, async id => {
        library ??= listAssets().then(files => new Map(files.map(a => [a.id, a])));
        let asset = (await library).get(id);
        let prepared = !connection.originalModels && asset && await savedModel(asset);
        const check = () => {
          if (connection !== current || !connection.connected || !assetReferences(connection.canonical, true).has(id)) throw new Error('Сцена сменилась.');
        };
        check();
        if (!prepared) {
          asset = await getAsset(id, { modelBytes: !connection.originalModels });
          if (!asset) throw new Error('Файл отсутствует в библиотеке ГМа: ' + id);
          check();
          text(`Подготовка для игроков · ${asset.name}…`);
          prepared = asset.kind === 'image'
            ? await deliverMap(asset, connection.mapMode)
            : await deliverModel(asset, connection.originalModels);
        }
        check();
        const { blob, ...details } = prepared;
        const meta = { name: asset.name, kind: asset.kind, ...details };
        if (connection.catalog.some(a => a.id === id && a.delivery === 'legacy')) meta.copyOf = asset.hash;
        text(`Передача материалов · ${asset.name}…`);
        await roomJSON(connection.base, `/api/rooms/${connection.id}/assets/${encodeURIComponent(id)}`, {
          method: 'POST', token: connection.token, body: blob, signal: AbortSignal.timeout(120000),
          headers: { 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify(meta)) },
        });
        if (details.delivery === 'placeholder') notify(`«${asset.name}» превышает лимит. Для полной детализации открой новую партию с оригиналами.`, true);
      }, error => { failure = error; notify('Передача материалов: ' + error.message, true); });
      if (current === connection && current.connected) text(failure?.message || 'Материалы текущей сцены переданы.');
    } finally { if (uploading === connection) uploading = null; }
  }
  function attach(connection, credentials) {
    current?.dispose(); current = connection; uploaded.clear();
    Object.assign(session, connection.session);
    state.roomSession = true;
    state.localHistory?.stacks.clear();
    if (credentials) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(credentials)); if (connection.session.role === 'gm') localStorage.setItem(OWNER_SESSION_KEY, JSON.stringify(credentials)); }
    connection.listeners.add(display);
    connection.attach({ state, apply: reconciler, onError: message => notify(message, true) });
    $('network-create-form').hidden = true; $('network-connected').hidden = false;
    $('network-close-room').hidden = connection.session.role !== 'gm';
    $('network-upload').hidden = connection.session.role !== 'gm';
    $('network-invite-row').hidden = !connection.inviteToken;
    displayHosting();
    display(connection); if (!connection.ws) connection.connect();
  }
  $('open-network').onclick = async () => {
    $('network-backdrop').hidden = false; block();
    if (room) return;
    $('network-create').disabled = true;
    try { await loadSetup(); }
    catch (e) { text(e.message); }
    finally { methods.render(); }
    if (current) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(OWNER_SESSION_KEY) || 'null');
      $('network-resume').hidden = !saved;
    } catch {}
  };
  $('network-mode').onchange = () => {
    $('network-method-status').textContent = '';
    const remote = $('network-mode').value === 'remote';
    $('network-remote').hidden = !remote;
    $('network-server').required = remote; $('network-key').required = remote;
    $('network-create').disabled = !remote && !setup;
    displayHosting();
  };
  $('network-lan-address').onchange = updateInvitations;
  $('network-internet-address').onchange = updateInvitations;
  $('network-internet').onclick = async () => {
    $('network-internet').disabled = true; $('network-hosting-status').textContent = 'Настраиваю роутер…';
    if (current) $('network-reachability').textContent = 'Подготавливаю приглашение и проверяю доступ извне…';
    try { await loadSetup('/api/multiplayer/internet', 'POST', { recheck: true }); }
    catch (e) { $('network-hosting-status').textContent = e.message; if (current && !$('network-invite').value) $('network-reachability').textContent = 'Не удалось получить интернет-адрес: ' + e.message; }
    finally { $('network-internet').disabled = false; }
  };
  $('network-copy-diagnostics').onclick = async () => {
    try {
      await loadSetup();
      const report = JSON.stringify({ app: 'PerspectiveVTT', nodeConnection: 'direct', hosting: setup.hosting, browser: navigator.userAgent, manualAddress: manualURL || null }, null, 2);
      $('network-diagnostics').value = report;
      try { await navigator.clipboard.writeText(report); text('Диагностика скопирована: адреса интерфейсов, порт и UPnP; ключи и данные партии не включены.'); }
      catch { $('network-diagnostics').hidden = false; $('network-diagnostics').select(); text('Выделенная диагностика: нажми Ctrl+C.'); }
    } catch (e) { text(e.message); }
  };
  $('network-apply-url').onclick = () => {
    try {
      const value = $('network-public-url').value.trim();
      manualURL = value ? serverOrigin(value) : '';
      localStorage.setItem('hollowtable-public-url-v2', manualURL);
      displayHosting();
    } catch (e) { $('network-hosting-status').textContent = e.message; }
  };
  $('network-auto-address').onclick = () => {
    manualURL = ''; $('network-public-url').value = '';
    localStorage.removeItem('hollowtable-public-url-v1'); localStorage.removeItem('hollowtable-public-url-v2'); displayHosting();
  };
  $('close-network').onclick = () => { $('network-backdrop').hidden = true; block(); };
  $('network-backdrop').addEventListener('click', e => { if (e.target === $('network-backdrop')) { $('network-backdrop').hidden = true; block(); } });
  $('network-create-form').onsubmit = async event => {
    event.preventDefault();
    const local = $('network-mode').value !== 'remote';
    await methods.open(async () => {
      if (local && !setup) throw new Error('Перезапусти PerspectiveVTT: локальный сервер партии недоступен.');
      const base = local ? setup.url : serverOrigin($('network-server').value), key = local ? setup.key : $('network-key').value.trim();
      const project = clone(state.project);
      for (const record of project.extensions || []) for (const field of ['entry', 'manifestUrl']) {
        const url = new URL(record.manifest[field]);
        if (url.origin === window.location.origin && url.pathname.startsWith('/examples/extensions/')) record.manifest[field] = base + url.pathname;
      }
      text('Открываю партию…');
      const status = await roomRequest(base, '/api/rooms/status');
      const snapshot = await roomRequest(base, '/api/rooms', { token: key, body: { name: $('network-room-name').value.trim() || state.active.name, project } });
      const credentials = { base, id: snapshot.id, token: snapshot.token, inviteToken: snapshot.inviteToken,
        publicURL: status.publicURL || (setup?.url === base ? setup.publicURL : base),
        originalModels: $('network-model-quality').value === 'original', mapMode: $('network-map-quality').value };
      attach(new RoomConnection(credentials, snapshot), credentials);
      if (local && methods.method() === 'direct' && !setup.hosting.localOnly && (setup.hosting.status === 'idle' || setup.hosting.externalCheck?.status === 'not-tested')) await $('network-internet').onclick();
    }, local);
  };
  $('network-resume').onclick = async () => {
    let saved, local;
    try {
      saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(OWNER_SESSION_KEY));
      local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(saved.base).hostname);
    } catch { text('Не удалось прочитать сохранённую партию.'); return; }
    $('network-mode').value = local ? 'local' : 'remote';
    $('network-mode').onchange();
    await methods.open(async () => {
      let snapshot;
      try { snapshot = await roomRequest(saved.base, `/api/rooms/${saved.id}/session`, { token: saved.token }); }
      catch (e) {
        if (!local || !setup || setup.url === saved.base) throw e;
        snapshot = await roomRequest(setup.url, `/api/rooms/${saved.id}/session`, { token: saved.token });
        saved = { ...saved, base: setup.url };
      }
      attach(new RoomConnection(saved, snapshot), saved);
      if (localHosting() && methods.method() === 'direct' && !setup.hosting.localOnly && setup.hosting.externalCheck?.status === 'not-tested') await $('network-internet').onclick();
    }, local);
  };
  $('network-copy-invite').onclick = async () => {
    try { await navigator.clipboard.writeText($('network-invite').value); text('Ссылка скопирована.'); }
    catch { $('network-invite').select(); text('Выделенная ссылка: нажми Ctrl+C.'); }
  };
  $('network-copy-lan').onclick = async () => {
    try { await navigator.clipboard.writeText($('network-lan-invite').value); text('Ссылка для сети скопирована.'); }
    catch { $('network-lan-invite').select(); text('Выделенная ссылка: нажми Ctrl+C.'); }
  };
  $('network-upload').onclick = uploadMaterials;
  $('network-leave').onclick = async () => {
    if (!room) {
      try { await methods.stop(); }
      catch (error) { notify('Не удалось подтвердить остановку туннеля. Закрой игру для отключения.', true); }
    }
    current?.dispose(); current = null; sessionStorage.removeItem(SESSION_KEY);
    if (room) { window.location.href = window.location.origin; return; }
    state.occupiedAvatars = null;
    state.packages?.sync();
    state.networkBlocked = false; state.roomSession = false; $('network-indicator').textContent = 'Локальная игра';
    $('network-invite').value = $('network-lan-invite').value = '';
    $('network-resume').hidden = !localStorage.getItem(OWNER_SESSION_KEY);
    $('network-create-form').hidden = false; $('network-connected').hidden = true; displayHosting(); block(); text('Ты вышел. Комната сохранена. Для подключения игроков PerspectiveVTT должен быть запущен у хоста.');
  };
  $('network-close-room').onclick = async () => {
    if (!current || !confirm('Закрыть комнату для всех и удалить её серверную копию? Локальная библиотека ГМа останется.')) return;
    try {
      await current.waitForIdle(); await flush();
      const final = await roomRequest(current.base, `/api/rooms/${current.id}`, { token: current.token, method: 'DELETE' });
      current.canonical = final.project; current.apply(); await flush();
      localStorage.removeItem(OWNER_SESSION_KEY); $('network-resume').hidden = true; await $('network-leave').onclick();
    }
    catch (e) { text(e.message); }
  };
  if (room) attach(room);
  return { capture: (...args) => current?.capture(...args), get connection() { return current; }, dispose: () => { current?.dispose(); void methods.stop().catch(() => {}); } };
}
