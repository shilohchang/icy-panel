import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { AppError, badRequest, forbidden, notFound } from '../errors.js';
import { bt } from '../bt/client.js';
import { runOp, opsForUser, summarizeSsh, OP_MAP } from '../bt/ops.js';
import {
  MENUS,
  PERMISSION_CATALOG,
  ROLE_LABEL,
  permissionsOf,
  hasPermission,
  resolveScope,
  visibleMenus,
  type Role,
} from '../permissions.js';
import { peerFingerprint, requireUser, type AuthContext } from '../auth/session.js';
import {
  allAssigned,
  assignOwnership,
  createInvite,
  createUser,
  deleteCredential,
  deleteInvite,
  deleteUser,
  deviceByFingerprint,
  devicesOfUser,
  findUserById,
  findUserByName,
  listAudit,
  listInvites,
  listUsers,
  releaseOwnership,
  revokeDevice,
  setUserStatus,
  updateUserRole,
  writeAudit,
  credentialsOfUser,
} from '../store.js';
import { all } from '../db.js';
import { inviteCode } from '../pki/index.js';

const READ_ONLY = /\.(list|read|total|disk|network|summary)$/;

async function ctx(req: FastifyRequest): Promise<AuthContext> {
  return requireUser(req);
}

export const apiRoutes: FastifyPluginAsync = async (app) => {
  /* ---------------- 当前会话 ---------------- */
  app.get('/api/me', async (req) => {
    const { user, fingerprint } = await ctx(req);
    const device = deviceByFingerprint(fingerprint);
    return {
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        roleLabel: ROLE_LABEL[user.role],
      },
      permissions: permissionsOf(user.role, user.extraPerms),
      menus: visibleMenus(user.role, user.extraPerms),
      menuCatalog: MENUS,
      ops: opsForUser(user),
      scopes: {
        site: resolveScope(user.role, user.extraPerms, 'site.view'),
        database: resolveScope(user.role, user.extraPerms, 'database.view'),
        files: resolveScope(user.role, user.extraPerms, 'files'),
      },
      device: device
        ? {
            fingerprint: device.fingerprint,
            label: device.label,
            expiresAt: device.expires_at,
            subject: device.subject,
          }
        : null,
      gateway: {
        name: config.serverName,
        origin: config.webauthn.origin,
        bt: bt.health(),
        sessionMinutes: config.auth.sessionMinutes,
      },
    };
  });

  app.get('/api/health', async () => ({
    ok: true,
    bt: bt.health(),
    uptime: Math.round(process.uptime()),
  }));

  /* ---------------- 通用操作入口 ---------------- */
  app.post<{ Params: { key: string } }>('/api/op/:key', async (req, reply) => {
    const { user, fingerprint, ip } = await ctx(req);
    const key = req.params.key;
    const op = OP_MAP.get(key);
    if (!op) throw notFound(`未知操作：${key}`);

    const params = (req.body ?? {}) as Record<string, unknown>;
    const started = Date.now();
    try {
      const result = await runOp(user, key, params);
      if (!READ_ONLY.test(key) || !result.ok) {
        writeAudit({
          userId: user.id,
          username: user.username,
          role: user.role,
          ip,
          op: key,
          target: result.target,
          ok: result.ok,
          ms: result.ms,
          detail: op.dangerous ? '高危操作' : '',
        });
      }
      return { ok: result.ok, data: result.data, ms: result.ms };
    } catch (err) {
      const status = err instanceof AppError ? err.status : 502;
      writeAudit({
        userId: user.id,
        username: user.username,
        role: user.role,
        ip,
        op: key,
        target: String(params.webname ?? params.name ?? params.path ?? params.id ?? ''),
        ok: false,
        ms: Date.now() - started,
        detail: (err as Error).message,
      });
      if (err instanceof AppError) {
        return reply.status(status).send({ ok: false, error: { code: err.code, message: err.message } });
      }
      return reply.status(status).send({ ok: false, error: { code: 'upstream', message: (err as Error).message } });
    }
  });

  /* ---------------- 概览聚合 ---------------- */
  app.get('/api/overview', async (req) => {
    const { user, ip } = await ctx(req);
    if (!hasPermission(user.role, user.extraPerms, 'system.view')) throw forbidden('没有查看系统状态的权限');

    const [total, disk, network] = await Promise.allSettled([
      bt.call('/system', { action: 'GetSystemTotal' }),
      bt.call('/system', { action: 'GetDiskInfo' }),
      bt.call('/system', { action: 'GetNetWork' }),
    ]);

    const pick = (r: PromiseSettledResult<{ raw: any }>) =>
      r.status === 'fulfilled' ? r.value.raw : null;

    const t = pick(total) ?? {};
    const memTotal = Number(t.memTotal ?? 0);
    const memUsed = Number(t.memRealUsed ?? 0);
    const d = pick(disk) ?? {};
    const n = pick(network) ?? {};

    const siteScope = resolveScope(user.role, user.extraPerms, 'site.view');
    let siteCount = 0;
    if (siteScope) {
      try {
        const res = await runOp(user, 'site.list', { p: 1, limit: 200 });
        const arr = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
        siteCount = arr.length;
      } catch {
        siteCount = 0;
      }
    }

    return {
      ok: true,
      system: {
        os: t.system ?? '',
        panelVersion: t.version ?? '',
        uptime: t.time ?? '',
        cpuCores: Number(t.cpuNum ?? 0),
        cpuUsage: Number(t.cpuRealUsed ?? 0),
        memTotal,
        memUsed,
        memUsage: memTotal ? Math.round((memUsed / memTotal) * 100) : 0,
        load: t.loadAverage ?? null,
      },
      disk: {
        total: Number(d?.size?.[0] ?? 0),
        used: Number(d?.size?.[1] ?? 0),
        free: Number(d?.size?.[2] ?? 0),
        usage: Number(d?.size?.[3] ?? 0),
      },
      network: {
        up: Number(n.up ?? 0),
        down: Number(n.down ?? 0),
        upTotal: Number(n.upTotal ?? 0),
        downTotal: Number(n.downTotal ?? 0),
      },
      siteCount,
      errors: {
        total: total.status === 'rejected' ? (total.reason as Error).message : null,
        disk: disk.status === 'rejected' ? (disk.reason as Error).message : null,
        network: network.status === 'rejected' ? (network.reason as Error).message : null,
      },
      ip,
    };
  });

  /* ---------------- 用户与权限（管理员） ---------------- */
  const requireAdmin = async (req: FastifyRequest) => {
    const c = await ctx(req);
    if (c.user.role !== 'admin') throw forbidden('仅超级管理员可操作');
    return c;
  };

  app.get('/api/users', async (req) => {
    const { user } = await requireAdmin(req);
    const rows = listUsers();
    return {
      ok: true,
      users: rows.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        role: u.role,
        roleLabel: ROLE_LABEL[u.role],
        status: u.status,
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        permissions: permissionsOf(u.role, u.extra_perms ? u.extra_perms.split(',') : []),
        passkeys: credentialsOfUser(u.id).length,
        devices: devicesOfUser(u.id).length,
        sites: allAssigned('site').filter((s) => s.user_id === u.id).map((s) => s.name),
      })),
      permissionCatalog: PERMISSION_CATALOG,
      self: user.id,
    };
  });

  app.post('/api/users', async (req) => {
    const { user, ip } = await requireAdmin(req);
    const body = z
      .object({
        username: z.string().min(2).max(32).regex(/^[a-zA-Z0-9_.-]+$/),
        displayName: z.string().max(32).optional(),
        role: z.enum(['admin', 'ops', 'user']),
        withInvite: z.boolean().optional(),
      })
      .parse(req.body ?? {});
    if (findUserByName(body.username)) throw badRequest('用户名已存在');
    const id = randomUUID();
    createUser({
      id,
      username: body.username,
      displayName: body.displayName || body.username,
      role: body.role as Role,
    });
    let code: string | null = null;
    if (body.withInvite !== false) {
      code = inviteCode();
      createInvite({
        code,
        username: body.username,
        role: body.role as Role,
        note: '首次设备注册',
        maxUses: 1,
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdBy: user.id,
      });
    }
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'user.create', target: body.username, ok: true, detail: `角色 ${body.role}` });
    return { ok: true, id, invite: code };
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', async (req) => {
    const { user, ip } = await requireAdmin(req);
    const body = z
      .object({ role: z.enum(['admin', 'ops', 'user']).optional(), status: z.enum(['active', 'disabled']).optional() })
      .parse(req.body ?? {});
    const target = findUserById(req.params.id);
    if (!target) throw notFound('用户不存在');
    if (body.role) updateUserRole(target.id, body.role as Role);
    if (body.status) setUserStatus(target.id, body.status);
    writeAudit({
      userId: user.id,
      username: user.username,
      role: user.role,
      ip,
      op: 'user.update',
      target: target.username,
      ok: true,
      detail: JSON.stringify(body),
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/users/:id', async (req) => {
    const { user, ip } = await requireAdmin(req);
    if (req.params.id === user.id) throw badRequest('不能删除自己');
    const target = findUserById(req.params.id);
    if (!target) throw notFound('用户不存在');
    deleteUser(target.id);
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'user.delete', target: target.username, ok: true });
    return { ok: true };
  });

  /* ---------------- 设备证书 ---------------- */
  app.get('/api/devices', async (req) => {
    const { user } = await ctx(req);
    const rows =
      user.role === 'admin'
        ? all<any>(
            `SELECT d.*, u.username FROM devices d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.created_at DESC`,
          )
        : devicesOfUser(user.id);
    return {
      ok: true,
      devices: rows.map((d: any) => ({
        id: d.id,
        username: d.username ?? user.username,
        label: d.label,
        fingerprint: d.fingerprint,
        subject: d.subject,
        expiresAt: d.expires_at,
        revoked: !!d.revoked,
        createdAt: d.created_at,
        lastSeenAt: d.last_seen_at,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req) => {
    const { user, ip } = await requireAdmin(req);
    const row = all<any>('SELECT * FROM devices WHERE id = ?', req.params.id)[0];
    if (!row) throw notFound('设备不存在');
    revokeDevice(row.id);
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'device.revoke', target: row.fingerprint.slice(0, 16), ok: true });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/passkeys/:id', async (req) => {
    const { user } = await ctx(req);
    const own = credentialsOfUser(user.id);
    const target = own.find((c) => c.id === req.params.id);
    if (!target) throw notFound('通行密钥不存在');
    if (own.length <= 1) throw badRequest('至少保留一个通行密钥，否则将无法登录');
    deleteCredential(target.id);
    return { ok: true };
  });

  /* ---------------- 邀请码 ---------------- */
  app.get('/api/invites', async (req) => {
    await requireAdmin(req);
    return { ok: true, invites: listInvites() };
  });

  app.post('/api/invites', async (req) => {
    const { user, ip } = await requireAdmin(req);
    const body = z
      .object({
        username: z.string().min(2).max(32),
        role: z.enum(['admin', 'ops', 'user']).optional(),
        days: z.coerce.number().int().min(1).max(90).optional(),
      })
      .parse(req.body ?? {});
    const target = findUserByName(body.username);
    if (!target) throw notFound('用户不存在');
    const code = inviteCode();
    createInvite({
      code,
      username: target.username,
      role: (body.role as Role) ?? target.role,
      note: '设备注册',
      maxUses: 1,
      expiresAt: Date.now() + (body.days ?? 7) * 24 * 3600 * 1000,
      createdBy: user.id,
    });
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'invite.create', target: target.username, ok: true });
    return { ok: true, code };
  });

  app.delete<{ Params: { code: string } }>('/api/invites/:code', async (req) => {
    await requireAdmin(req);
    deleteInvite(req.params.code);
    return { ok: true };
  });

  /* ---------------- 审计日志 ---------------- */
  app.get('/api/audit', async (req) => {
    const { user } = await ctx(req);
    if (!hasPermission(user.role, user.extraPerms, 'audit.view')) throw forbidden('没有审计日志权限');
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(500).optional(), offset: z.coerce.number().int().min(0).optional() })
      .parse(req.query ?? {});
    const rows = listAudit({
      limit: q.limit ?? 100,
      offset: q.offset ?? 0,
      userId: user.role === 'admin' ? undefined : user.id,
    });
    return { ok: true, rows };
  });

  /* ---------------- 资源归属分配 ---------------- */
  app.get('/api/ownership', async (req) => {
    await requireAdmin(req);
    const users = listUsers();
    return {
      ok: true,
      sites: allAssigned('site').map((s) => ({
        name: s.name,
        userId: s.user_id,
        username: users.find((u) => u.id === s.user_id)?.username ?? '-',
      })),
      databases: allAssigned('database').map((s) => ({
        name: s.name,
        userId: s.user_id,
        username: users.find((u) => u.id === s.user_id)?.username ?? '-',
      })),
    };
  });

  app.post('/api/ownership', async (req) => {
    const { user, ip } = await requireAdmin(req);
    const body = z
      .object({ kind: z.enum(['site', 'database']), name: z.string().min(1).max(64), userId: z.string().min(1) })
      .parse(req.body ?? {});
    if (body.userId === '__none__') {
      releaseOwnership(body.kind, body.name);
      writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'ownership.release', target: `${body.kind}:${body.name}`, ok: true });
      return { ok: true };
    }
    const target = findUserById(body.userId);
    if (!target) throw notFound('用户不存在');
    assignOwnership(body.kind, body.name, target.id);
    writeAudit({ userId: user.id, username: user.username, role: user.role, ip, op: 'ownership.assign', target: `${body.kind}:${body.name}`, ok: true, detail: target.username });
    return { ok: true };
  });

  /* ---------------- SSH 摘要（仅管理员） ---------------- */
  app.get('/api/ssh-summary', async (req) => {
    const { user } = await ctx(req);
    if (user.role !== 'admin') throw forbidden('仅超级管理员可查看');
    const res = await bt.call('/files', { action: 'GetFileBody', path: '/etc/ssh/sshd_config' });
    return { ok: true, data: summarizeSsh(res.raw) };
  });

  /* ---------------- 权限目录 ---------------- */
  app.get('/api/permissions', async () => ({
    ok: true,
    catalog: PERMISSION_CATALOG,
    roles: { admin: ROLE_LABEL.admin, ops: ROLE_LABEL.ops, user: ROLE_LABEL.user },
  }));
};
