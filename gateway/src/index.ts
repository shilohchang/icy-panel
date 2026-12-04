import Fastify from 'fastify';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config, assertRuntimeConfig } from './config.js';
import { migrate } from './db.js';
import { AppError } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { closeAllHelloPorts } from './auth/hello.js';
import { apiRoutes } from './routes/api.js';
import { peerFingerprint } from './auth/session.js';
import { deviceByFingerprint, purgeTickets } from './store.js';

const problems = assertRuntimeConfig();
if (problems.length) {
  console.error('\n[IcyPanel] 启动前检查未通过：');
  for (const p of problems) console.error('  - ' + p);
  console.error('\n请先执行 `npm run cli -- init` 生成证书，并配置 gateway/.env\n');
  process.exit(1);
}

migrate();

const app = Fastify({
  logger: {
    level: process.env.ICYPANEL_LOG_LEVEL ?? 'info',
    transport: process.env.NODE_ENV === 'production' ? undefined : undefined,
  },
  trustProxy: false,
  bodyLimit: 8 * 1024 * 1024,
  https: {
    key: readFileSync(config.tls.key),
    cert: readFileSync(config.tls.cert),
    ca: readFileSync(config.tls.ca),
    requestCert: true,
    // 手工校验，便于返回结构化错误而不是直接断链
    rejectUnauthorized: false,
  },
});

/* ---------------- mTLS 强制校验 ---------------- */
/**
 * 只保护"客户端自有连接"的路由。
 * `/auth/register/*` 故意不在这里：它由浏览器发起，而浏览器手里没有设备证书，
 * 其安全边界是 10 分钟一次性 enrollToken（见 signEnrollToken）。
 * 同理 `/auth/login/*`、`/activate/*`、`/auth/desktop/complete` 靠票据/令牌而非 mTLS。
 */
const PROTECTED = ['/api', '/auth/desktop/ticket', '/auth/desktop/poll', '/auth/session'];

app.addHook('onRequest', async (req, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Referrer-Policy', 'no-referrer');

  const url = req.raw.url ?? '';
  const needsCert = PROTECTED.some((p) => url === p || url.startsWith(p + '/') || url.startsWith(p + '?'));
  if (!needsCert) return;

  const fp = peerFingerprint(req);
  if (!fp) {
    return reply.status(403).send({
      ok: false,
      error: { code: 'mtls_required', message: '必须提供有效的客户端证书（双向认证）' },
    });
  }
  const device = deviceByFingerprint(fp);
  if (!device) {
    return reply.status(403).send({
      ok: false,
      error: { code: 'device_unregistered', message: '该设备证书未登记，请先通过邀请码完成设备注册' },
    });
  }
  if (device.revoked) {
    return reply.status(403).send({
      ok: false,
      error: { code: 'device_revoked', message: '该设备证书已被吊销' },
    });
  }
});

/* ---------------- 登录页（通行密钥 WebAuthn 必须运行在合法 origin） ---------------- */
const webDir = path.join(config.root, 'web');
function sendWeb(reply: any, file: string, type: string) {
  const full = path.join(webDir, file);
  if (!existsSync(full)) {
    return reply.status(404).send('not found');
  }
  reply.header('Content-Type', type);
  reply.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
  );
  return reply.send(readFileSync(full));
}

/**
 * 根路径伪装：直接跳到配置里的地址（默认一个 B 站视频），
 * 让 18635 端口从外面看只是个普通站点，不看不出这是管理网关。
 * ICYPANEL_DECOY_URL 置空则回到通行密钥页（调试用）。
 */
app.get('/', async (_req, reply) => {
  const target = config.decoy;
  if (!target) return reply.redirect('/auth', 302);
  return reply.redirect(target, 302);
});
app.get('/auth', async (_req, reply) => sendWeb(reply, 'auth.html', 'text/html; charset=utf-8'));
app.get('/auth.js', async (_req, reply) => sendWeb(reply, 'auth.js', 'application/javascript; charset=utf-8'));
app.get('/favicon.ico', async (_req, reply) => reply.status(204).send());

/* ---------------- 错误处理 ---------------- */
app.setErrorHandler((err, req, reply) => {
  if (err instanceof AppError) {
    return reply.status(err.status).send({ ok: false, error: { code: err.code, message: err.message } });
  }
  if ((err as any).name === 'ZodError') {
    const issues = (err as any).issues ?? [];
    const msg = issues.map((i: any) => `${i.path?.join('.')}: ${i.message}`).join('；');
    return reply.status(400).send({ ok: false, error: { code: 'invalid_params', message: msg || '参数不合法' } });
  }
  req.log.error(err);
  const status = (err as any).statusCode >= 400 && (err as any).statusCode < 600 ? (err as any).statusCode : 500;
  const message = status >= 500 ? '服务内部错误' : (err as Error).message;
  return reply.status(status).send({
    ok: false,
    error: { code: 'internal', message },
  });
});

await app.register(authRoutes);
await app.register(apiRoutes);

setInterval(() => {
  try {
    purgeTickets();
  } catch {
    /* ignore */
  }
}, 60_000).unref();

try {
  await app.listen({ host: config.host, port: config.port });
  const health = {
    name: config.serverName,
    listen: `https://${config.host}:${config.port}`,
    origin: config.webauthn.origin,
    rpId: config.webauthn.rpId,
    panel: config.bt.baseUrl,
  };
  app.log.info({ ...health }, 'IcyPanel 网关已启动（mTLS 强制）');
  console.log(`\n  IcyPanel 网关已启动
  ├─ 监听      ${health.listen}
  ├─ 来源      ${health.origin}   (WebAuthn rpId: ${health.rpId})
  ├─ 宝塔面板  ${health.panel}
  └─ 通行密钥页 ${health.origin}/auth\n`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

// 退出时把一次性页面端口收干净
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    closeAllHelloPorts();
    process.exit(0);
  });
}
