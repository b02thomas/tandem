// A static file server for ui/ on 127.0.0.1 (ES modules do not load from file://). Used by the Playwright suite.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };

// The desktop overlay's page, under the paths the built app has (dist/): desktop.html, jarvis/ and workspace/.
const overlay = (path) => (path === '/desktop.html' ? '/overlay/desktop.html' : path.replace(/^\/jarvis\//, '/overlay/').replace(/^\/workspace\//, '/'));

export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const path = overlay(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) || file.includes(`${sep}node_modules${sep}`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve(Number(process.env.PORT) || 4173);
  console.log(`ui on http://127.0.0.1:${server.address().port}/`);
}
