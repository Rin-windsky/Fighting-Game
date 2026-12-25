import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './roomManager.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface FightServerHandle {
  server: Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  port: number;
  close: () => Promise<void>;
}

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

export function createFightServer(options?: {
  port?: number;
  host?: string;
  staticDir?: string;
}): Promise<FightServerHandle> {
  const port = options?.port ?? Number(process.env.PORT || 3000);
  const host = options?.host ?? '0.0.0.0';
  const staticDir =
    options?.staticDir ?? resolve(process.cwd(), 'dist', 'client');

  const roomManager = new RoomManager();
  const startedAt = Date.now();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (reqUrl.pathname === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          ok: true,
          rooms: roomManager.getRoomCount(),
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        }),
      );
      return;
    }

    serveStatic(reqUrl.pathname, staticDir, res);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: AliveWebSocket) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    roomManager.handleConnection(ws);
  });

  // Keep WebSocket connections alive across mobile carriers & cloud reverse proxies
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const ws = client as AliveWebSocket;
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25_000);
  heartbeat.unref?.();

  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, host, () => {
      server.off('error', rejectPromise);
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;

      const close = () =>
        new Promise<void>((res) => {
          clearInterval(heartbeat);
          roomManager.dispose();
          for (const client of wss.clients) {
            client.terminate();
          }
          wss.close(() => {
            server.close(() => res());
          });
        });

      resolvePromise({
        server,
        wss,
        roomManager,
        port: actualPort,
        close,
      });
    });
  });
}

function serveStatic(
  pathname: string,
  staticDir: string,
  res: ServerResponse,
): void {
  if (!existsSync(staticDir)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Shadow Clash server is running. Run `npm run build` to serve client assets.');
    return;
  }

  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  let safePath = normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
  if (safePath === '/' || safePath === '\\' || safePath === '') {
    safePath = 'index.html';
  } else {
    safePath = safePath.replace(/^[/\\]+/, '');
  }

  let fullPath = join(staticDir, safePath);
  if (!fullPath.startsWith(staticDir) || !existsSync(fullPath) || statSync(fullPath).isDirectory()) {
    fullPath = join(staticDir, 'index.html');
  }

  if (!existsSync(fullPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';

  try {
    const content = readFileSync(fullPath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    });
    res.end(content);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

// Direct CLI execution check (works for both `tsx src/server/index.ts` and bundled `node dist/server/index.js`)
const isDirectRun = (() => {
  try {
    const currentFile = resolve(fileURLToPath(import.meta.url));
    const entryFile = process.argv[1] ? resolve(process.argv[1]) : '';
    return currentFile === entryFile;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  createFightServer()
    .then(({ port }) => {
      console.log(`[shadow-clash] Server listening on http://0.0.0.0:${port}`);
    })
    .catch((err) => {
      console.error('[shadow-clash] Failed to start server:', err);
      process.exit(1);
    });
}
