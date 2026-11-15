export function isDocumentationIPv4(address) {
  return /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/.test(address);
}

export function serverOrigin(value) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Укажи корневой HTTP/HTTPS-адрес без пути, параметров и пароля.');
  if (isDocumentationIPv4(url.hostname)) throw new Error(`Адрес ${url.hostname} зарезервирован для примеров (TEST-NET). Нужен настоящий адрес компьютера ГМа.`);
  return url.origin;
}

export function invitationURL(base, id, inviteToken) {
  if (!base || !inviteToken) return '';
  const url = new URL('/', serverOrigin(base));
  url.searchParams.set('room', id);
  url.hash = new URLSearchParams({ invite: inviteToken }).toString();
  return url.href;
}
