// Tuna's confirmation cookie is deliberately absent from credential-free API
// requests. The provider documents this header for fetch, not page navigation.
function viaTuna(base) {
  const url = new URL(base);
  return url.protocol === 'https:' && url.hostname.endsWith('.2na.am');
}

function unexpectedResponse(base, status) {
  const source = viaTuna(base) ? 'через Tuna' : 'с сервера';
  const action = status >= 500 ? 'Попроси ведущего проверить подключение.' : 'Открой полную ссылку приглашения ещё раз.';
  return new Error(`Не удалось получить данные партии ${source} (HTTP ${status}). ${action}`);
}

export async function roomFetch(base, path, { token, headers, ...options } = {}) {
  const response = await fetch(base.replace(/\/$/, '') + path, {
    ...options, cache: 'no-store', credentials: 'omit',
    headers: {
      ...headers,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(viaTuna(base) ? { 'tuna-skip-browser-warning': '1' } : {}),
    },
  });
  // An interstitial can be HTTP 200. It is neither room JSON nor a cacheable asset.
  if (/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers?.get('content-type') || '')) {
    await response.body?.cancel();
    throw unexpectedResponse(base, response.status);
  }
  return response;
}

export async function roomJSON(base, path, options) {
  const response = await roomFetch(base, path, options);
  let data;
  try { data = await response.json(); }
  catch (error) {
    if (error instanceof SyntaxError) throw unexpectedResponse(base, response.status);
    throw error;
  }
  if (!response.ok) throw new Error(data?.error || 'HTTP ' + response.status);
  return data;
}
