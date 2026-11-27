import http from 'node:http';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, normalize, relative, resolve } from 'node:path';

const port = Number(process.env.PORT || 4173);
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml']
]);

export function createStaticServer(rootDir = process.cwd()) {
  const serverRoot = realpathSync(resolve(rootDir));
  return http.createServer((request, response) => {
    const rawPath = (request.url || '/').split('?')[0].split('#')[0] || '/';
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      response.writeHead(400).end('bad encoded path');
      return;
    }
    if (decodedPath.includes('\0')) {
      response.writeHead(400).end('bad path');
      return;
    }
    const cleanPath = normalize(decodedPath.replace(/^([/\\])+/, ''));
    let filePath = resolve(join(serverRoot, cleanPath));
    const relativePath = relative(serverRoot, filePath);
    if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    if (existsSync(filePath) && !statSync(filePath).isDirectory()) {
      const realFilePath = realpathSync(filePath);
      const realRelativePath = relative(serverRoot, realFilePath);
      if (realRelativePath.startsWith('..') || isAbsolute(realRelativePath)) {
        response.writeHead(403).end('forbidden');
        return;
      }
      filePath = realFilePath;
    } else {
      filePath = resolve(join(serverRoot, 'index.html'));
    }
    response.writeHead(200, {
      'content-type': types.get(extname(filePath)) || 'application/octet-stream',
      'cache-control': 'no-store'
    });
    createReadStream(filePath).pipe(response);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createStaticServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`MutantLab serving at http://127.0.0.1:${port}/`);
  });
}
