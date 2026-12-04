import https from 'node:https';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Windows Hello 确认页的临时端口
 *
 * 桌面浏览器要打开的那一页（`/auth?ticket=…`）默认和 API 共用一个固定端口，
 * 任何知道域名的人都能打开它。这里给每张登录票据单独开一个**随机端口**的
 * 一次性 HTTPS 服务，只提供「页面 + 页面所需的几个接口」，票据用掉或超时即关。
 *
 * - 只监听 https，证书与主端口一致；
 * - 只放行 GET /auth、GET /auth.js 与 POST /auth/*（转发到主端口处理）；
 * - 端口从 ICYPANEL_HELLO_PORT_RANGE 里随机挑，挑不到就退回主端口（返回 null，
 *   调用方继续用 origin 上的地址，功能不降级）。
 */

interface HelloSession {
  server: https.Server;
  timer: NodeJS.Timeout;
  port: number;
}

const sessions = new Map<string, HelloSession>();

const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

function webDir() {
  return path.join(config.root, 'web');
}

function parseRange(raw: string): [number, number] | null {
  const m = /^(\d{2,5})\s*-\s*(\d{2,5})$/.exec(raw.trim());
  if (!m) return null;
  const lo = Math.max(1024, Number(m[1]));
  const hi = Math.min(65535, Number(m[2]));
  if (hi <= lo) return null;
  return [lo, hi];
}

function listen(server: https.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

/** 把页面发来的接口请求转发给主端口（同机回环） */
function proxy(req: IncomingMessage, res: ServerResponse, pathname: string) {
  const body: Buffer[] = [];
  req.on('data', (c: Buffer) => body.push(c));
  req.on('end', () => {
    const payload = Buffer.concat(body);
    const upstream = https.request(
      {
        hostname: '127.0.0.1',
        port: config.port,
        path: pathname,
        method: req.method,
        rejectUnauthorized: false,
        headers: {
          'content-type': req.headers['content-type'] ?? 'application/json',
          'content-length': payload.length,
          accept: 'application/json',
          'user-agent': String(req.headers['user-agent'] ?? 'IcyPanel-Hello/1.0'),
          // 最后一步 /auth/desktop/complete 需要用登录返回的 Bearer 令牌，
          // 页面是从临时端口发请求的，这里必须原样转发
          ...(req.headers.authorization ? { authorization: String(req.headers.authorization) } : {}),
          // 告诉主端口「页面实际是从哪个 origin 发起的」，WebAuthn 校验要用
          'x-icypanel-origin': `https://${String(req.headers.host ?? `127.0.0.1:${config.port}`)}`,
          ...(req.headers.origin ? { origin: String(req.headers.origin) } : {}),
        },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers as any);
        up.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: { code: 'proxy_failed', message: '网关暂时不可用' } }));
    });
    upstream.end(payload);
  });
}

function servePage(res: ServerResponse, file: string, type: string) {
  const full = path.join(webDir(), file);
  if (!existsSync(full)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': type, 'content-security-policy': CSP });
  res.end(readFileSync(full));
}

/**
 * 为一张票据开一个随机端口的一次性页面。
 * 返回端口；未启用或端口耗尽时返回 null。
 */
export async function openHelloPort(ticket: string, ttlMs: number): Promise<number | null> {
  if (!config.hello.enabled) return null;
  const range = parseRange(config.hello.range);
  if (!range) return null;

  const [lo, hi] = range;
  const key = readFileSync(config.tls.key);
  const cert = readFileSync(config.tls.cert);

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const port = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (port === config.port || sessions.has(ticket)) return null;

    const server = https.createServer({ key, cert }, (req, res) => {
      const url = new URL(req.url ?? '/', `https://127.0.0.1:${port}`);
      if (req.method === 'GET' && (url.pathname === '/auth' || url.pathname === '/auth/')) {
        servePage(res, 'auth.html', 'text/html; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/auth.js') {
        servePage(res, 'auth.js', 'application/javascript; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/favicon.ico') {
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'POST' && url.pathname.startsWith('/auth/')) {
        proxy(req as any, res, url.pathname);
        return;
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    });
    server.on('clientError', (_e, socket) => socket.destroy());

    try {
      const actual = await listen(server, port);
      const timer = setTimeout(() => closeHelloPort(ticket), ttlMs);
      timer.unref?.();
      sessions.set(ticket, { server, timer, port: actual });
      return actual;
    } catch {
      /* 端口被占用，换一个再试 */
    }
  }
  return null;
}

/** 票据完成/失效后立即回收端口 */
export function closeHelloPort(ticket: string) {
  const s = sessions.get(ticket);
  if (!s) return;
  sessions.delete(ticket);
  clearTimeout(s.timer);
  setTimeout(() => {
    try {
      s.server.close();
    } catch {
      /* 忽略 */
    }
  }, 500).unref?.();
}

/** 进程退出前全部关掉 */
export function closeAllHelloPorts() {
  for (const ticket of [...sessions.keys()]) closeHelloPort(ticket);
}

/**
 * 判断某个 origin 是否属于本网关的一次性端口（同域名 + 落在允许区间）。
 * 用于 WebAuthn 校验时额外放行本次的临时 origin。
 */
export function isHelloOrigin(origin: string): boolean {
  const range = parseRange(config.hello.range);
  if (!range || !origin) return false;
  try {
    const u = new URL(origin);
    const base = new URL(config.webauthn.origin);
    if (u.protocol !== base.protocol) return false;
    if (u.hostname !== base.hostname) return false;
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    return port >= range[0] && port <= range[1];
  } catch {
    return false;
  }
}

/** 把 origin 的端口换成临时端口 */
export function helloUrl(ticket: string, port: number): string {
  const u = new URL(config.webauthn.origin);
  u.port = String(port);
  u.pathname = '/auth';
  u.search = `?ticket=${encodeURIComponent(ticket)}`;
  return u.toString();
}
