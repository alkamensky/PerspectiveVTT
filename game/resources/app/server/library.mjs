import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { resolve, join } from 'node:path';
import { NodeDirectory } from './directory.mjs';
import { FolderLibrary } from '../src/storage/folder.js';
import { createProjectState } from '../src/core/project.js';

async function exists(file) { try { return (await stat(file)).isFile(); } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }

export async function openDefaultLibrary(basePath) {
  const base = resolve(basePath);
  // Reuse the user's previously connected assets/HOLLOWTABLE without making another copy.
  const path = !await exists(join(base, 'project.json')) && await exists(join(base, 'HOLLOWTABLE', 'project.json')) ? join(base, 'HOLLOWTABLE') : base;
  const folder = await new FolderLibrary(await NodeDirectory.create(path)).open();
  let fresh = !await folder.loadProject();
  if (fresh) await folder.saveProject(createProjectState(null).project);
  return { folder, path, get fresh() { return fresh; }, markUsed() { fresh = false; } };
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }
async function bytes(request, limit) {
  const chunks = []; let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw httpError(413, 'Файл слишком большой.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

export async function serveLibrary(request, response, url, library) {
  if (!url.pathname.startsWith('/api/library/')) return false;
  try {
    const host = request.headers.host;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(`http://${host}`).hostname)) throw httpError(403, 'Forbidden host');
    if (request.headers.origin && request.headers.origin !== `http://${host}`) throw httpError(403, 'Forbidden origin');
    if (request.headers['sec-fetch-site'] === 'cross-site') throw httpError(403, 'Forbidden site');
    const route = url.pathname.slice('/api/library/'.length);
    const folder = library.folder;
    if (route === 'status' && request.method === 'GET') json(response, { path: library.path, fresh: library.fresh });
    else if (route === 'project' && request.method === 'GET') json(response, await folder.loadProject());
    else if (route === 'project' && request.method === 'PUT') {
      const project = JSON.parse((await bytes(request, 32 * 1024 * 1024)).toString());
      if (project?.version !== 1 || !Array.isArray(project.scenes) || !project.scenes.length) throw httpError(400, 'Некорректный проект.');
      await folder.saveProject(project); library.markUsed(); json(response, { saved: true });
    } else if (route === 'assets' && request.method === 'GET') json(response, await folder.listAssets(url.searchParams.get('kind')));
    else if (route === 'assets' && request.method === 'POST') {
      const metadata = JSON.parse(decodeURIComponent(request.headers['x-hollowtable-asset'] || ''));
      if (typeof metadata.id !== 'string' || metadata.id.length > 128 || typeof metadata.name !== 'string' || metadata.name.length > 255) throw httpError(400, 'Некорректный материал.');
      const blob = new Blob([await bytes(request, 512 * 1024 * 1024)]);
      json(response, await folder.putAsset({ ...metadata, blob }, url.searchParams.get('preserveId') === '1'));
    } else if (route.startsWith('assets/') && request.method === 'GET') {
      const record = await folder.getAsset(decodeURIComponent(route.slice(7)));
      if (!record) throw httpError(404, 'Материал не найден.');
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      await pipeline(record.blob.stream(), response);
    } else if (route === 'verify' && request.method === 'POST') { await folder.verify(); json(response, { verified: true }); }
    else throw httpError(404, 'Unknown library endpoint');
  } catch (error) {
    if (response.headersSent) response.destroy();
    else json(response, { error: error.message }, error.status || 400);
  }
  return true;
}
