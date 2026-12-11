import assert from 'node:assert/strict';
import {once} from 'node:events';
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
