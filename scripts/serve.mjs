import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const identityHeader = 'x-tidebay-estates';
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg', '.png':'image/png', '.webp':'image/webp' };

export function serve(root = project) {
  return http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
      const [,directory] = relative.match(/^([^/]+)/) ?? [];
      if (!(relative === 'index.html' || ['assets','src'].includes(directory)) || relative.includes('\\') || relative.split('/').includes('..')) {
        res.writeHead(404).end();
        return;
      }
      const file = path.resolve(root, relative);
      const within = path.relative(root,file);
      if (within.startsWith('..') || path.isAbsolute(within)) { res.writeHead(404).end(); return; }
      const real = await fs.realpath(file);
      if (path.relative(root,real) !== within) { res.writeHead(404).end(); return; }
      const body = await fs.readFile(real);
      const headers = { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' };
      if (relative === 'index.html') headers[identityHeader] = '1';
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
}

export async function startLocal(root, port, openPage) {
  const server = serve(root);
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    if (!openPage || error.code !== 'EADDRINUSE') throw error;
  }

  const url = 'http://127.0.0.1:' + (server.address()?.port ?? port) + '/';
  try {
    if (openPage) {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' });
      await response.body?.cancel();
      if (!response.ok || response.headers.get(identityHeader) !== '1') {
        throw Error(server.listening ? 'Could not load the game at ' + url
          : 'Port ' + port + ' is already used by another app. Stop that server and relaunch.');
      }
      await openPage(url);
    }
    return { url, server: server.listening ? server : null };
  } catch (error) {
    if (server.listening) server.close();
    throw error;
  }
}

async function openWindowsBrowser(url) {
  const browser = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command', "Start-Process -ErrorAction Stop -FilePath '" + url + "'",
  ], { windowsHide: true, stdio: 'ignore' });
  const [code] = await once(browser, 'exit');
  if (code !== 0) throw Error('Could not open the default browser.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv.includes('--dist') ? path.join(project,'dist') : project;
  const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.slice(7) ?? 8120);
  const openPage = process.argv.includes('--open') ? openWindowsBrowser : undefined;
  try {
    const { url, server } = await startLocal(folder, port, openPage);
    console.log(url);
    if (openPage && server) console.log('Keep this window open while playing. Close it to stop the game server.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
