import test from 'node:test';
import assert from 'node:assert/strict';
import { roomRequest } from '../src/network/client.js';
import { RoomStorage } from '../src/network/storage.js';
import { makeScene } from '../src/core/project.js';

const tuna = 'https://table.a.2na.am';
const warning = () => new Response('<html>Private proxy diagnostic</html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

test('Tuna join and resume carry the API header without cookies or a retry', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(opts);
    if (!new Headers(opts.headers).has('tuna-skip-browser-warning')) return warning();
    return Response.json({ accepted: true });
  });
  const result = await roomRequest(tuna, '/api/rooms/test/join', { body: { inviteToken: 'example', name: 'Test' } });
  assert.ok(result.accepted);
  await roomRequest(tuna, '/api/rooms/test/session', { token: 'player' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].credentials, 'omit');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[1].headers.Authorization, 'Bearer player');
});
test('other hosts keep the regular headers and JSON error messages', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(new Headers(opts.headers).has('tuna-skip-browser-warning'), false);
    return Response.json({ error: 'Неверное приглашение.' }, { status: 403 });
  });
  for (const base of ['http://127.0.0.1:30000', 'https://demo.trycloudflare.com', 'https://x.2na.am.example', 'https://not2na.am']) {
    await assert.rejects(roomRequest(base, '/api/rooms/test/join', { body: {} }), /Неверное приглашение/);
  }
});
test('HTML or malformed responses show useful status without leaking the response or resending a join', async t => {
  let total = 0;
  t.mock.method(globalThis, 'fetch', async () => ++total === 1 ? warning() : new Response('<html>Private diagnostic</html>', { status: 502 }));
  for (const code of [200, 502]) {
    await assert.rejects(roomRequest(tuna, '/api/rooms/test/join', { body: {} }), error => {
      assert.match(error.message, /Tuna/);
      assert.match(error.message, new RegExp(String(code)));
      assert.doesNotMatch(error.message, /Unexpected token|Private|<html>/);
      return true;
    });
  }
  assert.equal(total, 2);
});
test('room material requests send the same header and never cache a proxy page', async t => {
  const scene = makeScene('Test', { imageId: 'map' });
  const project = { activeId: scene.id, scenes: [scene] };
  const storage = new RoomStorage({ base: tuna, id: 'test', token: 'test', canonical: project });
  t.after(() => storage.dispose());
  storage.update([{ id: 'map', hash: 'test' }], project);
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (++count === 1 || !new Headers(opts.headers).has('tuna-skip-browser-warning')) return warning();
    return new Response('map bytes');
  });
  await assert.rejects(storage.getAsset('map'), /Tuna/);
  const asset = await storage.getAsset('map');
  assert.equal(await asset.blob.text(), 'map bytes');
  assert.equal(count, 2);
});
