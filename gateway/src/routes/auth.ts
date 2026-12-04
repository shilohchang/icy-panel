import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { AppError, badRequest, forbidden, unauthorized } from '../errors.js';
import {
  addCredential,
  addDevice,
  approveActivation,
  burnTicket,
  completeTicket,
  consumeInvite,
  createTicket,
  credentialsOfUser,
  deviceByFingerprint,
  devicesOfUser,
  revokeDevice,
  findInvite,
  findTicket,
  findUserById,
  findUserByName,
  purgeTickets,
  touchDevice,
  touchLogin,
  writeAudit,
  type InviteRow,
  type TicketRow,
  type UserRow,
} from '../store.js';
import { issueClientCert, normalizeFingerprint } from '../pki/index.js';
import { closeHelloPort, helloUrl, isHelloOrigin, openHelloPort } from '../auth/hello.js';
import { one, run } from '../db.js';
import {
  authenticationOptions,
  putFlow,
  registrationOptions,
  takeFlow,
  verifyAuthentication,
  verifyRegistration,
} from '../auth/webauthn.js';
import {
  clientIp,
  peerFingerprint,
  requireUser,
  signEnrollToken,
  signSession,
  toSessionUser,
  verifyEnrollToken,
  verifySession,
} from '../auth/session.js';

/* ---------------- 工具 ---------------- */

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function sameHash(a: string, b: string) {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/* 简易速率限制：按 IP 计数 */
const hits = new Map<string, { n: number; reset: number }>();
function rateLimit(ip: string, key: string, limit = 12, windowMs = 60_000) {
  const k = `${key}:${ip}`;
  const now = Date.now();
  const cur = hits.get(k);
  if (!cur || cur.reset < now) {
    hits.set(k, { n: 1, reset: now + windowMs });
    return;
  }
  cur.n += 1;
  if (cur.n > limit) throw new AppError('操作过于频繁，请稍后再试', 429, 'rate_limited');
}

/** 激活码 = 一次性账号凭证，账号身份完全由它携带，客户端无需输入用户名 */
function resolveInvite(code: string): { invite: InviteRow; user: UserRow } {
  const invite = findInvite(code.trim());
  if (!invite) throw badRequest('激活码无效');
  if (invite.expires_at && invite.expires_at < Date.now()) throw badRequest('激活码已过期');
  if (invite.uses >= invite.max_uses) throw badRequest('激活码已被使用');
  const user = findUserByName(invite.username);
  if (!user) throw badRequest('该激活码对应的账号不存在');
  if (user.status !== 'active') throw forbidden('账号已停用');
  return { invite, user };
}

/** 为激活票据签发设备证书并标记通过 */
async function issueForTicket(t: TicketRow, user: UserRow, ip: string) {
  const issued = await issueClientCert({ username: user.username, userId: user.id });
  addDevice({
    id: randomUUID(),
    userId: user.id,
    fingerprint: issued.fingerprint,
    serial: issued.serial,
    subject: issued.subject,
    label: (() => {
      try {
        return (JSON.parse(t.payload || '{}').label as string) || '已激活设备';
      } catch {
        return '已激活设备';
      }
    })(),
    expiresAt: issued.notAfter,
    ip,
  });

  const token = await signSession(toSessionUser(user), issued.fingerprint);
  approveActivation(
    t.ticket,
    JSON.stringify({
      cert: issued.cert,
      key: issued.key,
      fingerprint: issued.fingerprint,
      notAfter: issued.notAfter,
      serial: issued.serial,
      username: user.username,
      token,
    }),
  );
  if (t.user_id) {
    try {
      const code = JSON.parse(t.payload || '{}').code as string | undefined;
      if (code) consumeInvite(code);
    } catch {
      /* 激活码已失效也无妨，证书已签发 */
    }
  }
  writeAudit({
    userId: user.id,
    username: user.username,
    role: user.role,
    ip,
    op: 'auth.activate',
    target: issued.fingerprint.slice(0, 16),
    ok: true,
    detail: '扫码激活，设备证书已签发',
  });
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  /* ============================================================
   * A. 电脑路径：激活码 → 签发证书 → 本机浏览器注册通行密钥
   * ============================================================ */
  app.post('/enroll', async (req) => {
    if (!config.enroll.enabled) throw forbidden('网关已关闭自助注册，请联系管理员签发证书');
    const ip = clientIp(req);
    rateLimit(ip, 'enroll', 6);

    const body = z
      .object({
        code: z.string().min(8).max(64),
        label: z.string().max(64).optional(),
      })
      .parse(req.body ?? {});

    const { invite, user } = resolveInvite(body.code);

    const issued = await issueClientCert({ username: user.username, userId: user.id });
    addDevice({
      id: randomUUID(),
      userId: user.id,
      fingerprint: issued.fingerprint,
      serial: issued.serial,
      subject: issued.subject,
      label: body.label ?? '默认设备',
      expiresAt: issued.notAfter,
    });
    consumeInvite(invite.code);
    writeAudit({
      userId: user.id,
      username: user.username,
      role: user.role,
      ip,
      op: 'auth.enroll',
      target: issued.fingerprint.slice(0, 16),
      ok: true,
      detail: `设备证书签发，有效期至 ${new Date(issued.notAfter).toISOString().slice(0, 10)}`,
    });

    return {
      ok: true,
      origin: config.webauthn.origin,
      username: user.username,
      displayName: user.display_name || user.username,
      hasPasskey: credentialsOfUser(user.id).length > 0,
      fingerprint: issued.fingerprint,
      notAfter: issued.notAfter,
      cert: issued.cert,
      key: issued.key,
      ca: config.tls.ca,
      enrollToken: await signEnrollToken(user.id, user.username, issued.fingerprint),
    };
  });

  /* ---------- 通行密钥注册（凭设备注册票据） ---------- */
  app.post('/auth/register/begin', async (req) => {
    const body = z.object({ enrollToken: z.string().min(10) }).parse(req.body ?? {});
    const t = await verifyEnrollToken(body.enrollToken);
    const user = findUserById(t.userId);
    if (!user) throw unauthorized('用户不存在');

    const creds = credentialsOfUser(user.id);
    const options = await registrationOptions(
      { id: user.id, username: user.username, displayName: user.display_name || user.username },
      creds.map((c) => ({ id: c.cred_id, transports: JSON.parse(c.transports || '[]') })),
    );
    const flow = putFlow({
      kind: 'register',
      challenge: options.challenge,
      userId: user.id,
      username: user.username,
    });
    return { ok: true, flowId: flow.id, options };
  });

  app.post('/auth/register/complete', async (req) => {
    const body = z.object({ flowId: z.string().uuid(), response: z.any() }).parse(req.body ?? {});
    const flow = takeFlow(body.flowId, 'register');
    const cred = await verifyRegistration(flow, body.response, allowedOrigins(req));
    if (!cred.credId) throw badRequest('注册信息不完整');
    addCredential({
      id: randomUUID(),
      userId: flow.userId,
      credId: cred.credId,
      publicKey: cred.publicKey,
      counter: cred.counter,
      transports: cred.transports,
      label: '通行密钥',
    });
    writeAudit({
      userId: flow.userId,
      username: flow.username,
      ip: clientIp(req),
      op: 'auth.passkey.register',
      target: cred.credId.slice(0, 12),
      ok: true,
    });
    return { ok: true };
  });

  /* ============================================================
   * B. 手机扫码路径：客户端出码 → 手机确认通行密钥 → 证书回传电脑
   * ============================================================ */

  /** 客户端用激活码换一张"待批准"的激活票据 */
  app.post('/activate/start', async (req) => {
    if (!config.enroll.enabled) throw forbidden('网关已关闭自助注册，请联系管理员签发激活码');
    const ip = clientIp(req);
    rateLimit(ip, 'activate-start', 8);

    const body = z
      .object({
        code: z.string().min(8).max(64),
        label: z.string().max(64).optional(),
      })
      .parse(req.body ?? {});

    const { user } = resolveInvite(body.code);
    purgeTickets();

    const ticket = randomBytes(24).toString('base64url');
    const claimSecret = randomBytes(32).toString('base64url');
    createTicket({
      id: randomUUID(),
      ticket,
      kind: 'activate',
      userId: user.id,
      claimHash: sha256(claimSecret),
      payload: JSON.stringify({ code: body.code.trim(), label: body.label ?? '已激活设备' }),
      ip,
      expiresAt: Date.now() + config.auth.ticketSeconds * 1000,
    });

    writeAudit({
      userId: user.id,
      username: user.username,
      role: user.role,
      ip,
      op: 'auth.activate.start',
      ok: true,
      detail: '生成扫码激活票据',
    });

    return {
      ok: true,
      ticket,
      claimSecret,
      username: user.username,
      displayName: user.display_name || user.username,
      hasPasskey: credentialsOfUser(user.id).length > 0,
      expiresIn: config.auth.ticketSeconds,
      qrUrl: `${config.webauthn.origin}/auth?activate=${encodeURIComponent(ticket)}`,
    };
  });

  /**
   * 新设备自助扫码绑定：不需要激活码，也不要求本机已有证书。
   * 手机用「已有的通行密钥」确认后，网关按该账号签发设备证书（旧设备自动解绑）。
   */
  app.post('/auth/scan/begin', async (req) => {
    if (!config.enroll.enabled) throw forbidden('网关已关闭自助绑定，请联系管理员签发激活码');
    const ip = clientIp(req);
    rateLimit(ip, 'scan-begin', 10);

    const body = z.object({ label: z.string().max(64).optional() }).parse(req.body ?? {});
    purgeTickets();

    const ticket = randomBytes(24).toString('base64url');
    const claimSecret = randomBytes(32).toString('base64url');
    createTicket({
      id: randomUUID(),
      ticket,
      kind: 'activate',
      userId: null,
      claimHash: sha256(claimSecret),
      payload: JSON.stringify({ label: body.label ?? '扫码绑定设备', scan: true }),
      ip,
      expiresAt: Date.now() + config.auth.ticketSeconds * 1000,
    });

    writeAudit({ ip, op: 'auth.scan.begin', ok: true, detail: '生成扫码绑定票据（无需激活码）' });

    return {
      ok: true,
      ticket,
      claimSecret,
      expiresIn: config.auth.ticketSeconds,
      qrUrl: `${config.webauthn.origin}/auth?activate=${encodeURIComponent(ticket)}`,
    };
  });

  /** 手机扫码后读取基本信息（不泄露账号以外内容） */
  app.post('/activate/info', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'activate-info', 40);
    const body = z.object({ ticket: z.string().min(16).max(128) }).parse(req.body ?? {});
    const t = findTicket(body.ticket);
    if (!t || t.kind !== 'activate') throw badRequest('二维码无效或已失效');
    if (t.expires_at < Date.now()) throw badRequest('二维码已过期，请在电脑上重新生成');
    const user = t.user_id ? findUserById(t.user_id) : undefined;
    if (!user) {
      if (t.user_id) throw badRequest('账号不存在');
      // 新设备自助扫码：票里没有账号，由手机端输入用户名后再确认
      return { ok: true, status: t.status, userless: true };
    }
    return {
      ok: true,
      status: t.status,
      username: user.username,
      displayName: user.display_name || user.username,
      role: user.role,
      hasPasskey: credentialsOfUser(user.id).length > 0,
    };
  });

  /** 手机上没有通行密钥：创建一把 */
  app.post('/activate/passkey/begin', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'activate-passkey', 10);
    const body = z.object({ ticket: z.string().min(16).max(128) }).parse(req.body ?? {});
    const { user } = ticketUser(body.ticket);
    const creds = credentialsOfUser(user.id);
    const options = await registrationOptions(
      { id: user.id, username: user.username, displayName: user.display_name || user.username },
      creds.map((c) => ({ id: c.cred_id, transports: JSON.parse(c.transports || '[]') })),
    );
    const flow = putFlow({ kind: 'register', challenge: options.challenge, userId: user.id, username: user.username });
    return { ok: true, flowId: flow.id, options };
  });

  app.post('/activate/passkey/complete', async (req) => {
    const body = z
      .object({ ticket: z.string().min(16).max(128), flowId: z.string().uuid(), response: z.any() })
      .parse(req.body ?? {});
    const ip = clientIp(req);
    const { ticket, user } = ticketUser(body.ticket);
    const flow = takeFlow(body.flowId, 'register');
    if (flow.userId !== user.id) throw forbidden('票据与账号不匹配');
    const cred = await verifyRegistration(flow, body.response, allowedOrigins(req));
    addCredential({
      id: randomUUID(),
      userId: user.id,
      credId: cred.credId,
      publicKey: cred.publicKey,
      counter: cred.counter,
      transports: cred.transports,
      label: '手机通行密钥',
    });
    touchLogin(user.id);
    await issueForTicket(ticket, user, ip);
    return { ok: true };
  });

  /** 手机上已有通行密钥：确认身份后放行 */
  app.post('/activate/confirm/begin', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'activate-confirm', 10);
    const body = z
      .object({
        ticket: z.string().min(16).max(128),
        /** 仅自助扫码的票需要：票里没有账号，由手机端指定 */
        username: z.string().min(2).max(32).regex(/^[a-zA-Z0-9_.-]+$/).optional(),
      })
      .parse(req.body ?? {});
    const { user } = bindTicket(body.ticket, body.username);
    const creds = credentialsOfUser(user.id);
    if (!creds.length) throw badRequest('该账号尚未绑定通行密钥');
    const options = await authenticationOptions(
      creds.map((c) => ({ id: c.cred_id, transports: JSON.parse(c.transports || '[]') })),
    );
    const flow = putFlow({ kind: 'login', challenge: options.challenge, userId: user.id, username: user.username });

    // 告知手机端：该账号当前已绑定的设备（绑定新设备会把这些旧设备自动解绑）
    const devices = devicesOfUser(user.id)
      .filter((d) => !d.revoked)
      .map((d) => ({ label: d.label || '未命名设备', boundAt: d.created_at, ip: d.ip || '' }));

    return {
      ok: true,
      flowId: flow.id,
      options,
      username: user.username,
      displayName: user.display_name || user.username,
      devices,
    };
  });

  app.post('/activate/confirm/complete', async (req) => {
    const body = z
      .object({
        ticket: z.string().min(16).max(128),
        flowId: z.string().uuid(),
        response: z.any(),
        username: z.string().min(2).max(32).regex(/^[a-zA-Z0-9_.-]+$/).optional(),
      })
      .parse(req.body ?? {});
    const ip = clientIp(req);
    const { ticket, user } = bindTicket(body.ticket, body.username);
    const flow = takeFlow(body.flowId, 'login');
    if (flow.userId !== user.id) throw forbidden('票据与账号不匹配');
    const responseId = String((body.response as any)?.id ?? '');
    const cred = credentialsOfUser(user.id).find((c) => c.cred_id === responseId);
    if (!cred) throw unauthorized('通行密钥不匹配');
    const { newCounter } = await verifyAuthentication(
      flow,
      body.response,
      {
        id: cred.cred_id,
        publicKey: cred.public_key,
        counter: cred.counter,
        transports: cred.transports,
      },
      allowedOrigins(req),
    );
    one('UPDATE credentials SET counter = ?, last_used_at = ? WHERE cred_id = ?', newCounter, Date.now(), cred.cred_id);
    touchLogin(user.id);

    // 自助扫码绑定：一个账号同一时间只保留一台已绑定设备，绑定新设备即解绑旧的
    let unbound = 0;
    if (!ticket.user_id) {
      for (const d of devicesOfUser(user.id)) {
        if (d.revoked) continue;
        revokeDevice(d.id);
        unbound += 1;
      }
      if (unbound > 0) {
        writeAudit({
          userId: user.id,
          username: user.username,
          role: user.role,
          ip,
          op: 'auth.device.unbind',
          ok: true,
          detail: `扫码绑定新设备，自动解绑 ${unbound} 台旧设备`,
        });
      }
      one('UPDATE tickets SET user_id = ? WHERE ticket = ?', user.id, ticket.ticket);
      ticket.user_id = user.id;
    }

    await issueForTicket(ticket, user, ip);
    return { ok: true, unbound };
  });

  /** 客户端轮询领取证书（必须持有 claimSecret） */
  app.post('/activate/poll', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'activate-poll', 200);
    const body = z
      .object({ ticket: z.string().min(16).max(128), claimSecret: z.string().min(16).max(128) })
      .parse(req.body ?? {});
    const t = findTicket(body.ticket);
    if (!t || t.kind !== 'activate') throw badRequest('票据不存在');
    if (!t.claim_hash || !sameHash(sha256(body.claimSecret), t.claim_hash)) {
      throw forbidden('领取凭证不匹配');
    }
    if (t.expires_at < Date.now()) {
      burnTicket(t.ticket);
      return { ok: false, status: 'expired' };
    }
    if (t.status !== 'approved') return { ok: true, status: 'pending' };

    let payload: any;
    try {
      payload = JSON.parse(t.payload || '{}');
    } catch {
      throw new AppError('票据数据损坏', 500, 'bad_ticket');
    }
    if (!payload.cert) throw new AppError('票据缺少证书', 500, 'bad_ticket');
    burnTicket(t.ticket); // 一次性
    return {
      ok: true,
      status: 'approved',
      cert: payload.cert,
      key: payload.key,
      fingerprint: payload.fingerprint,
      notAfter: payload.notAfter,
      username: payload.username,
      token: payload.token,
    };
  });

  /* ============================================================
   * C. 登录（用户名来自设备或票据，客户端无需输入）
   * ============================================================ */

  app.post('/auth/login/begin', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'login', 20);
    const body = z
      .object({ username: z.string().min(2).max(32).regex(/^[a-zA-Z0-9_.-]+$/) })
      .parse(req.body ?? {});
    const user = findUserByName(body.username);
    if (!user || user.status !== 'active') {
      const options = await authenticationOptions([{ id: 'AAAAAAAAAAAAAAAAAAAAAA', transports: [] }]);
      const flow = putFlow({ kind: 'login', challenge: options.challenge, userId: '', username: body.username });
      return { ok: true, flowId: flow.id, options };
    }
    const creds = credentialsOfUser(user.id);
    if (!creds.length) throw badRequest('该账号尚未绑定通行密钥，请改用手机扫码登录');
    const options = await authenticationOptions(
      creds.map((c) => ({ id: c.cred_id, transports: JSON.parse(c.transports || '[]') })),
    );
    const flow = putFlow({ kind: 'login', challenge: options.challenge, userId: user.id, username: user.username });
    return { ok: true, flowId: flow.id, options };
  });

  app.post('/auth/login/complete', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'login-complete', 30);
    const body = z.object({ flowId: z.string().uuid(), response: z.any() }).parse(req.body ?? {});
    const flow = takeFlow(body.flowId, 'login');
    if (!flow.userId) {
      writeAudit({ username: flow.username, ip, op: 'auth.login', ok: false, detail: '账号不存在或已停用' });
      throw unauthorized('用户名或通行密钥不正确');
    }
    const user = findUserById(flow.userId);
    if (!user || user.status !== 'active') throw unauthorized('账号不可用');

    const responseId = String((body.response as any)?.id ?? '');
    const cred = credentialsOfUser(user.id).find((c) => c.cred_id === responseId);
    if (!cred) {
      writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'auth.login', ok: false, detail: '未知凭据' });
      throw unauthorized('通行密钥不匹配');
    }
    const { newCounter } = await verifyAuthentication(
      flow,
      body.response,
      {
        id: cred.cred_id,
        publicKey: cred.public_key,
        counter: cred.counter,
        transports: cred.transports,
      },
      allowedOrigins(req),
    );
    one('UPDATE credentials SET counter = ?, last_used_at = ? WHERE cred_id = ?', newCounter, Date.now(), cred.cred_id);
    touchLogin(user.id);

    const sessionUser = toSessionUser(user);
    const token = await signSession(sessionUser, '');
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'auth.login', ok: true });
    return {
      ok: true,
      token,
      user: {
        id: sessionUser.id,
        username: sessionUser.username,
        displayName: sessionUser.displayName,
        role: sessionUser.role,
      },
    };
  });

  /** 登录页通过票据得知"是谁在登录"，因此不需要输入用户名 */
  app.post('/auth/ticket/info', async (req) => {
    const ip = clientIp(req);
    rateLimit(ip, 'ticket-info', 60);
    const body = z.object({ ticket: z.string().min(16).max(128) }).parse(req.body ?? {});
    const t = findTicket(body.ticket);
    if (!t || t.kind !== 'login') throw badRequest('二维码无效或已失效');
    if (t.expires_at < Date.now()) throw badRequest('二维码已过期，请在客户端重新生成');
    const user = t.user_id ? findUserById(t.user_id) : undefined;
    return {
      ok: true,
      status: t.status,
      username: user?.username ?? '',
      displayName: user?.display_name || user?.username || '',
      hasPasskey: user ? credentialsOfUser(user.id).length > 0 : false,
    };
  });

  /* ---------- 桌面端票据流程 ---------- */
  app.post('/auth/desktop/ticket', async (req) => {
    const fp = peerFingerprint(req);
    if (!fp) throw forbidden('需要设备证书');
    const device = deviceByFingerprint(fp);
    if (!device || device.revoked) throw forbidden('该设备未授权或已被吊销');
    purgeTickets();
    const ticket = randomBytes(24).toString('base64url');
    createTicket({
      id: randomUUID(),
      ticket,
      kind: 'login',
      fingerprint: fp,
      userId: device.user_id,
      ip: clientIp(req),
      expiresAt: Date.now() + config.auth.ticketSeconds * 1000,
    });
    // Windows Hello 确认页走一次性随机端口：票据用完/超时即关，页面上不再暴露在固定端口
    const fallbackUrl = `${config.webauthn.origin}/auth?ticket=${encodeURIComponent(ticket)}`;
    const port = await openHelloPort(ticket, config.auth.ticketSeconds * 1000 + 30_000);
    req.log.info(
      { ticket: ticket.slice(0, 6), helloPort: port ?? 0 },
      port ? '已为本次登录开启一次性确认页端口' : '未启用一次性端口，使用固定端口',
    );
    return {
      ok: true,
      ticket,
      expiresIn: config.auth.ticketSeconds,
      url: port ? helloUrl(ticket, port) : fallbackUrl,
      /** 临时端口不可达时（例如安全组没放行）客户端会退回这个地址 */
      fallbackUrl,
    };
  });

  app.post('/auth/desktop/poll', async (req) => {
    const fp = peerFingerprint(req);
    if (!fp) throw forbidden('需要设备证书');
    const body = z.object({ ticket: z.string().min(16).max(128) }).parse(req.body ?? {});
    const t = findTicket(body.ticket);
    if (!t) throw badRequest('票据不存在');
    if (t.fingerprint !== fp) throw forbidden('票据与当前设备不匹配');
    if (t.expires_at < Date.now()) {
      closeHelloPort(t.ticket);
      return { ok: false, status: 'expired' };
    }
    if (t.status === 'approved') {
      burnTicket(t.ticket);
      closeHelloPort(t.ticket);
      return { ok: true, status: 'approved', token: t.token, userId: t.user_id };
    }
    return { ok: true, status: 'pending' };
  });

  /** 浏览器完成通行密钥后调用，把会话交给发起票据的设备 */
  app.post('/auth/desktop/complete', async (req) => {
    const body = z.object({ ticket: z.string().min(16).max(128) }).parse(req.body ?? {});
    const header = String(req.headers.authorization ?? '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw unauthorized('缺少访问令牌');
    const claims = await verifySession(token);
    if (claims.fp !== '') throw badRequest('票据只能由浏览器会话完成');

    const t = findTicket(body.ticket);
    if (!t) throw badRequest('票据不存在或已过期');
    if (t.expires_at < Date.now()) throw badRequest('票据已过期');
    if (t.status === 'approved') throw badRequest('票据已被使用');

    const user = findUserById(claims.sub);
    if (!user) throw unauthorized('用户不存在');

    const device = deviceByFingerprint(t.fingerprint);
    if (!device || device.revoked) throw forbidden('发起登录的设备已被吊销');

    const bound = await signSession(toSessionUser(user), normalizeFingerprint(t.fingerprint));
    completeTicket(t.ticket, user.id, bound);
    writeAudit({
      userId: user.id,
      username: user.username,
      role: user.role,
      ip: t.ip,
      op: 'auth.desktop.approve',
      target: t.fingerprint.slice(0, 16),
      ok: true,
    });
    return { ok: true };
  });

  /* ---------- 设备自检 ---------- */
  app.get('/auth/device', async (req) => {
    const fp = peerFingerprint(req);
    if (!fp) return { ok: true, authorized: false, reason: '未提供客户端证书' };
    const device = deviceByFingerprint(fp);
    if (!device) return { ok: true, authorized: false, reason: '证书未登记' };
    if (device.revoked) return { ok: true, authorized: false, reason: '证书已吊销' };
    touchDevice(fp);
    const user = findUserById(device.user_id);
    return {
      ok: true,
      authorized: true,
      fingerprint: fp,
      label: device.label,
      expiresAt: device.expires_at,
      user: user ? { username: user.username, displayName: user.display_name, role: user.role } : null,
      hasPasskey: user ? credentialsOfUser(user.id).length > 0 : false,
    };
  });

  app.get('/auth/session', async (req) => {
    const ctx = await requireUser(req);
    return { ok: true, user: ctx.user, fingerprint: ctx.fingerprint };
  });
};

/** 校验激活票据（未过期、待批准），返回用户 */
function ticketUser(ticket: string): { ticket: TicketRow; user: UserRow } {
  const t = findTicket(ticket);
  if (!t || t.kind !== 'activate') throw badRequest('二维码无效或已失效');
  if (t.expires_at < Date.now()) throw badRequest('二维码已过期，请在电脑上重新生成');
  if (t.status === 'approved') throw badRequest('该二维码已使用');
  const user = t.user_id ? findUserById(t.user_id) : undefined;
  if (!user) throw badRequest('账号不存在');
  if (user.status !== 'active') throw forbidden('账号已停用');
  return { ticket: t, user };
}

/**
 * WebAuthn 允许的 origin。
 * 页面可能来自一次性随机端口（那时代理会带上 x-icypanel-origin），
 * 浏览器的 clientDataJSON.origin 是「协议+域名+端口」，必须把它一并放行。
 */
function allowedOrigins(req: { headers: Record<string, unknown> }): string[] {
  const list = [config.webauthn.origin];
  for (const raw of [req.headers['x-icypanel-origin'], req.headers.origin]) {
    const value = String(raw ?? '');
    if (value && isHelloOrigin(value)) list.push(value);
  }
  return [...new Set(list)];
}

/**
 * 扫码绑定用的票据解析：
 * - 激活码开出的票自带账号；
 * - 新设备自助扫码（/auth/scan/begin）开出的票没有账号，由手机端输入用户名后解析。
 */
function bindTicket(ticket: string, username?: string): { ticket: TicketRow; user: UserRow } {
  const t = findTicket(ticket);
  if (!t || t.kind !== 'activate') throw badRequest('二维码无效或已失效');
  if (t.expires_at < Date.now()) throw badRequest('二维码已过期，请在电脑上重新生成');
  if (t.status === 'approved') throw badRequest('该二维码已使用');

  if (t.user_id) {
    const user = findUserById(t.user_id);
    if (!user) throw badRequest('账号不存在');
    if (user.status !== 'active') throw forbidden('账号已停用');
    return { ticket: t, user };
  }

  if (!username) throw badRequest('请输入要绑定的账号');
  const user = findUserByName(username.trim());
  if (!user || user.status !== 'active') throw unauthorized('账号不存在或已停用');
  return { ticket: t, user };
}
