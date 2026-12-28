const names = { zerotier: 'ZeroTier', cloudflare: 'Cloudflare', tuna: 'Tuna', vps: 'свой VPS' };
const hints = {
  direct: 'Игра на твоём ПК. Для доступа через интернет игра попробует настроить роутер и проверить внешний адрес. В одной сети можно использовать локальную ссылку.',
  zerotier: 'Подключи свой ПК и всех игроков к одной сети ZeroTier. Приглашение будет работать внутри этой сети. Роутер настраивать не нужно.',
  tuna: 'Игрокам нужен только браузер. Войди в Tuna один раз. Трафик идёт через Tuna, а временная ссылка содержит внешний IP подключения. При первом входе игроки могут увидеть предупреждение Tuna.',
  cloudflare: 'Игрокам нужен только браузер. Cloudflare выдаст временную ссылку без регистрации. Трафик идёт через Cloudflare. В некоторых сетях России связь может прерываться.',
  vps: 'Игра остаётся на твоём ПК. На VPS нужен HTTPS-прокси с WebSocket на 127.0.0.1 и указанный порт. Заранее проверь вход по SSH с ключом через порт 22.',
};
async function request(action, options = {}) {
  const response = await fetch('/api/multiplayer/tunnel', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...options }), keepalive: action === 'stop',
    signal: AbortSignal.timeout(action === 'login' ? 190000 : action === 'start' ? 100000 : 5000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Сервис туннелей недоступен.');
  return result;
}

export function inviteMethods({ getSetup, loadSetup, refresh, connected }) {
  const el = key => document.getElementById('network-' + key);
  const method = () => el('mode').value === 'remote' ? 'direct' : el('create-form').elements.method.value;
  const isTunnel = () => ['tuna', 'cloudflare', 'vps'].includes(method());
  let origin = '', pending = false, watching, message = '';
  const status = text => { el('method-status').textContent = text; };

  function render() {
    const remote = el('mode').value === 'remote', selected = method();
    el('methods').hidden = remote;
    el('method-hint').textContent = hints[selected];
    el('tuna-login').hidden = selected !== 'tuna';
    el('vps').hidden = selected !== 'vps';
    for (const id of ['vps-origin', 'vps-ssh', 'vps-port']) {
      el(id).disabled = selected !== 'vps';
      el(id).required = selected === 'vps';
    }
    const urls = getSetup()?.hosting.zeroTierURLs || [], previous = el('zt').value;
    el('zt-row').hidden = selected !== 'zerotier' || urls.length < 2;
    el('zt').replaceChildren(...urls.map(url => new Option(new URL(url).hostname, url)));
    if (urls.includes(previous)) el('zt').value = previous;
    el('advanced').hidden = remote || selected !== 'direct';
    el('create').textContent = selected === 'direct' ? 'Открыть для сети' : 'Создать приглашение';
    el('create').disabled = pending || (!remote && !getSetup());
    el('methods').disabled = el('mode').disabled = el('resume').disabled = pending;
    el('cancel').hidden = !pending || !isTunnel();
    el('tunnel-toggle').hidden = !isTunnel();
    el('tunnel-toggle').textContent = origin ? 'Отключить туннель' : 'Создать новую ссылку';
  }
  function updateInvite(connection) {
    const selected = method();
    const base = selected === 'zerotier' ? el('zt').value : message ? '' : origin;
    el('invite-label').textContent = 'Приглашение · ' + names[selected];
    el('invite').placeholder = selected === 'zerotier' ? 'Сеть ZeroTier недоступна' : 'Туннель отключён';
    el('internet-address-row').hidden = el('lan-row').hidden = true;
    el('lan-invite').value = '';
    el('reachability').dataset.status = base ? 'confirmed' : 'blocked';
    el('reachability').textContent = selected === 'zerotier'
      ? (base ? 'Отправь ссылку участникам этой сети ZeroTier.' : 'Проверь подключение ZeroTier и открой панель снова.')
      : message || (base ? 'HTTPS и WebSocket проверены с этого ПК. Отправь полную ссылку игрокам лично.' : 'Туннель отключён. Партия остаётся на твоём ПК.');
    el('copy-invite').textContent = 'Копировать приглашение';
    el('copy-invite').disabled = !base || !connection.inviteToken;
    return base;
  }
  function clear() { clearInterval(watching); origin = ''; message = ''; }
  async function stop() {
    const running = origin || pending;
    clear();
    if (isTunnel() && running) await request('stop');
  }
  async function prepare() {
    if (method() === 'zerotier') {
      await loadSetup();
      if (!el('zt').value) throw new Error('Сеть ZeroTier не найдена. Подключись к сети, дождись выдачи IPv4 и повтори попытку.');
    }
    if (!isTunnel()) return;
    const provider = method();
    const result = await request('start', { provider, ...(provider === 'vps' ? {
      origin: el('vps-origin').value.trim(), ssh: el('vps-ssh').value.trim(), remotePort: el('vps-port').value,
    } : {}) });
    if (!result.origin || result.provider !== provider) throw new Error('Не удалось получить адрес туннеля.');
    origin = result.origin;
    el('cancel').hidden = true;
    message = '';
    watching = setInterval(async () => {
      const current = watching;
      try {
        const check = await request('status');
        if (current !== watching) return;
        if (check.origin === origin && check.provider === provider) {
          if (message) { message = ''; refresh(); }
          return;
        }
        clear();
        message = 'Связь с туннелем потеряна. Создай новую ссылку и передай её игрокам.';
        refresh();
      } catch {
        if (current !== watching) return;
        message = 'Не удалось проверить туннель. Проверь связь с сервером партии.';
        refresh();
      }
    }, 5000);
  }
  async function open(callback, local) {
    if (pending) return;
    pending = true;
    status(local && isTunnel() ? 'Создаю туннель и проверяю HTTPS и WebSocket…' : '');
    render();
    try {
      if (local) await prepare();
      await callback();
      status('');
    } catch (error) {
      if (origin && !connected()) await stop().catch(() => {});
      status(error.message);
    } finally { pending = false; render(); }
  }
  el('methods').onchange = e => {
    if (e.target.name === 'method') { status(''); refresh(); }
  };
  el('tuna-login').onclick = async () => {
    pending = true; render(); status('Подтверди вход в Tuna в открывшемся браузере.');
    try { await request('login'); status('Вход выполнен. Можно создавать приглашение.'); }
    catch (error) { status(error.message); }
    finally { pending = false; render(); }
  };
  el('cancel').onclick = () => stop().catch(error => status(error.message));
  el('tunnel-toggle').onclick = async () => {
    el('tunnel-toggle').disabled = true;
    el('reachability').textContent = origin ? 'Отключаю туннель…' : 'Проверяю новый адрес…';
    try { if (origin) await stop(); else { pending = true; await prepare(); } }
    catch (error) { message = error.message; }
    finally { pending = false; el('tunnel-toggle').disabled = false; refresh(); }
  };
  window.addEventListener('pagehide', () => { void stop().catch(() => {}); });
  return { method, render, updateInvite, stop, open };
}
