import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { createLocalServer } from '../server/local.mjs';

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'perspective-local-'));
  t.after(async () => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep));
    await rm(path, { recursive: true, force: true });
  });
  return { PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_ASSETS: path, HOLLOWTABLE_EXTERNAL_CHECK: '0' };
}

test('shared server lifecycle exposes the host and player servers and releases both ports on close', async t => {
  const service = await createLocalServer({ env: await fixture(t) });
  t.after(() => service.close());
  const setup = await (await fetch(service.url + '/api/multiplayer/setup')).json();
  assert.equal(new URL(setup.url).port, String(service.roomPort));
  assert.equal((await fetch(service.url + '/api/library/project')).status, 200);
  assert.equal((await fetch(setup.url + '/api/rooms/status')).status, 200);
  await Promise.all([service.close(), service.close()]);
  await assert.rejects(fetch(service.url));
  await assert.rejects(fetch(setup.url + '/api/rooms/status'));
});

test('failed host startup also releases the player server, allowing an immediate retry', async t => {
  const env = await fixture(t);
  const occupied = createServer();
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  t.after(() => { if (occupied.listening) occupied.close(); });
  env.PORT = String(occupied.address().port);
  await assert.rejects(createLocalServer({ env }), { code: 'EADDRINUSE' });
  await new Promise(resolve => occupied.close(resolve));
  const service = await createLocalServer({ env });
  await service.close();
});
