import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const JS = 'text/javascript; charset=utf-8';
const assets = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['web/app.js', JS]],
  ['/worker.js', ['web/worker.js', JS]],
  ['/charts.js', ['web/charts.js', JS]],
  ...['wav', 'estimate', 'resample', 'demo'].map((name) => [`/core/${name}.js`, [`core/${name}.js`, JS]]),
]);

export function startServer(port = 8090) {
  return createServer({requestTimeout: 8000, headersTimeout: 5000}, (request, response) => {
    if (request.headers.host !== `127.0.0.1:${response.socket.localPort}`) {
      response.writeHead(403).end('Use the configured loopback address.');
      return;
    }
    const asset = assets.get(request.url);
    if (!asset || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end('Page not found.');
      return;
    }
    let contents;
    try {
      contents = readFileSync(new URL(asset[0], import.meta.url));
    } catch {
      response.writeHead(503, {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      }).end(request.method === 'HEAD' ? undefined : 'The Clockhush installation is incomplete. Reinstall the application files.');
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset[1], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; media-src blob:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    response.end(request.method === 'HEAD' ? undefined : contents);
  }).listen(port, '127.0.0.1');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const value = process.env.CLOCKHUSH_PORT ?? '8090';
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) throw new Error('CLOCKHUSH_PORT must be an integer from 1 to 65535.');
  const server = startServer(port);
  server.once('listening', () => console.log(`Clockhush listening at http://127.0.0.1:${port}`));
}
