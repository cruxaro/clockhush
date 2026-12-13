import assert from 'node:assert/strict';
import {once} from 'node:events';
import {copyFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {startServer} from '../server.js';

test('server binds loopback and serves audited assets with no audio upload endpoint', async (t) => {
  const server = startServer(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  assert.equal(server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.match(await page.text(), /Audio clock drift/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*media-src blob:.*worker-src 'self'/);
  assert.equal((await fetch(base + '/worker.js')).status, 200);
  assert.equal((await fetch(base + '/test/audio.test.js')).status, 404);
  assert.equal((await fetch(base + '/upload', {method: 'POST', body: 'fake wav'})).status, 404);
});

test('an incomplete installation returns a diagnostic and still serves intact assets', async (t) => {
  const installation = await mkdtemp(join(tmpdir(), 'clockhush-install-'));
  t.after(() => rm(installation, {recursive: true, force: true}));
  await mkdir(join(installation, 'web'));
  await copyFile(new URL('../server.js', import.meta.url), join(installation, 'server.mjs'));
  await copyFile(new URL('../web/index.html', import.meta.url), join(installation, 'web/index.html'));
  const {startServer: startInstalledServer} = await import(pathToFileURL(join(installation, 'server.mjs')));
  const server = startInstalledServer(0);
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const unavailable = await fetch(base + '/app.js', {signal: AbortSignal.timeout(2000)});
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.match(await unavailable.text(), /installation is incomplete/);
  assert.equal((await fetch(base + '/app.js', {method: 'HEAD'})).status, 503);
  assert.equal((await fetch(base)).status, 200);
});
