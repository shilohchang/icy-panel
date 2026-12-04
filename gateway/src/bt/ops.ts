import path from 'node:path';
import { z } from 'zod';
import { bt, BtError, type BtParams } from './client.js';
import { config } from '../config.js';
import { AppError, badRequest, forbidden } from '../errors.js';
import { hasPermission, resolveScope, type Role, type Scope } from '../permissions.js';
import { assignOwnership, ownedNames, ownerOf, type UserRow } from '../store.js';

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  extraPerms: string[];
}

export interface OpDef {
  key: string;
  title: string;
  group: 'system' | 'site' | 'database' | 'file' | 'cron' | 'log' | 'security';
  /** 宝塔路由，如 /site */
  path: string;
  /** 宝塔 action，由服务端固定，客户端无法指定 */
  action: string;
  /** 固定附加参数 */
  fixed?: BtParams;
  /** 权限基名，如 site.view / site.manage；配合 scope 得到全量或仅自己 */
  base?: string;
  /** 归属字段（单对象操作的入参名） */
  ownerParam?: string;
  /** 归属字段（列表结果里的字段名），用于按归属过滤 */
  listField?: string;
  /** 归属资源类型 */
  ownKind?: 'site' | 'database';
  /** 纯管理员操作 */
  adminOnly?: boolean;
  /** 高危操作（审计标红） */
  dangerous?: boolean;
  /** 参数白名单与校验 */
  schema?: z.ZodRawShape;
  /** 文件路径类操作的路径模式 */
  pathMode?: 'site-root' | 'site-log';
  /** 调用成功后登记归属 */
  claimOwnershipFrom?: string;
}

const paging = {
  p: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  search: z.string().max(128).optional(),
};

export const OPS: OpDef[] = [
  /* ---------------- 系统 ---------------- */
  {
    key: 'system.total',
    title: '系统总览',
    group: 'system',
    path: '/system',
    action: 'GetSystemTotal',
    base: 'system.view',
  },
  {
    key: 'system.disk',
    title: '磁盘信息',
    group: 'system',
    path: '/system',
    action: 'GetDiskInfo',
    base: 'system.view',
  },
  {
    key: 'system.network',
    title: '网络流量',
    group: 'system',
    path: '/system',
    action: 'GetNetWork',
    base: 'system.view',
  },

  /* ---------------- 网站 ---------------- */
  {
    key: 'site.list',
    title: '网站列表',
    group: 'site',
    path: '/data',
    action: 'getData',
    fixed: { table: 'sites', type: -1, order: 'id desc' },
    base: 'site.view',
    listField: 'name',
    ownKind: 'site',
    schema: paging,
  },
  {
    key: 'site.add',
    title: '创建网站',
    group: 'site',
    path: '/site',
    action: 'AddSite',
    base: 'site.manage',
    ownKind: 'site',
    dangerous: true,
    claimOwnershipFrom: 'webname',
    schema: {
      webname: z.string().min(1).max(64),
      path: z.string().max(256).optional(),
      ps: z.string().max(128).optional(),
      // 面板 PHP 版本 id；不同类型站点由面板自身限制
      type_id: z.coerce.number().int().min(0).max(99).optional(),
      type: z.string().max(16).optional(),
      port: z.coerce.number().int().min(1).max(65535).optional(),
      ftp: z.enum(['true', 'false']).optional(),
      sql: z.enum(['true', 'false']).optional(),
    },
  },
  {
    key: 'site.delete',
    title: '删除网站',
    group: 'site',
    path: '/site',
    action: 'DeleteSite',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'webname',
    dangerous: true,
    schema: {
      id: z.coerce.number().int().min(1),
      webname: z.string().min(1).max(64),
      ftp: z.enum(['0', '1']).optional(),
      database: z.enum(['0', '1']).optional(),
      port: z.coerce.number().int().optional(),
    },
  },
  {
    key: 'site.start',
    title: '启用网站',
    group: 'site',
    path: '/site',
    action: 'SiteStart',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'name',
    schema: {
      name: z.string().min(1).max(64),
      // 11.x 的 SiteStart 同时接受 id，带上可提高兼容性
      id: z.coerce.number().int().min(1).optional(),
      webname: z.string().min(1).max(64).optional(),
    },
  },
  {
    key: 'site.stop',
    title: '停用网站',
    group: 'site',
    path: '/site',
    action: 'SiteStop',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'name',
    schema: {
      name: z.string().min(1).max(64),
      id: z.coerce.number().int().min(1).optional(),
      webname: z.string().min(1).max(64).optional(),
    },
  },
  {
    // 11.x 没有 SetSite；改根目录必须走 SetPath，面板会同步重写站点配置
    key: 'site.setpath',
    title: '修改网站根目录',
    group: 'site',
    path: '/site',
    action: 'SetPath',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'webname',
    dangerous: true,
    schema: {
      id: z.coerce.number().int().min(1),
      webname: z.string().min(1).max(64),
      path: z.string().min(1).max(256),
    },
  },
  {
    key: 'site.setrunpath',
    title: '修改运行目录',
    group: 'site',
    path: '/site',
    action: 'SetSiteRunPath',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'webname',
    dangerous: true,
    schema: {
      id: z.coerce.number().int().min(1),
      webname: z.string().min(1).max(64),
      /** 相对站点根目录，例如 public、'' 表示根 */
      runPath: z.string().max(128),
    },
  },
  {
    key: 'site.setps',
    title: '修改网站备注',
    group: 'site',
    path: '/data',
    action: 'setData',
    base: 'site.manage',
    ownKind: 'site',
    ownerParam: 'webname',
    schema: {
      webname: z.string().min(1).max(64),
      table: z.literal('sites'),
      id: z.coerce.number().int().min(1),
      field: z.literal('ps'),
      value: z.string().max(128),
    },
  },

  /* ---------------- 数据库 ---------------- */
  {
    key: 'database.list',
    title: '数据库列表',
    group: 'database',
    path: '/data',
    action: 'getData',
    fixed: { table: 'databases', order: 'id desc' },
    base: 'database.view',
    listField: 'name',
    ownKind: 'database',
    schema: paging,
  },
  {
    key: 'database.add',
    title: '创建数据库',
    group: 'database',
    path: '/database',
    action: 'AddDatabase',
    base: 'database.manage',
    ownKind: 'database',
    dangerous: true,
    claimOwnershipFrom: 'name',
    schema: {
      name: z.string().min(1).max(64),
      db_user: z.string().min(1).max(64),
      password: z.string().min(8).max(128),
      type: z.enum(['MySQL', 'MariaDB']).optional(),
      ps: z.string().max(128).optional(),
    },
  },
  {
    key: 'database.delete',
    title: '删除数据库',
    group: 'database',
    path: '/database',
    action: 'DeleteDatabase',
    base: 'database.manage',
    ownKind: 'database',
    ownerParam: 'name',
    dangerous: true,
    schema: { name: z.string().min(1).max(64), id: z.coerce.number().int().min(1) },
  },

  /* ---------------- 文件 ---------------- */
  {
    key: 'file.list',
    title: '目录列表',
    group: 'file',
    path: '/files',
    action: 'GetDir',
    base: 'files',
    pathMode: 'site-root',
    schema: {
      path: z.string().min(1).max(512),
      p: z.coerce.number().int().min(1).max(10000).optional(),
      size: z.coerce.number().int().min(1).max(2000).optional(),
      search: z.string().max(128).optional(),
    },
  },
  {
    key: 'file.read',
    title: '读取文件',
    group: 'file',
    path: '/files',
    action: 'GetFileBody',
    base: 'files',
    pathMode: 'site-root',
    schema: { path: z.string().min(1).max(512) },
  },
  {
    key: 'file.save',
    title: '保存文件',
    group: 'file',
    path: '/files',
    action: 'SaveFile',
    base: 'files',
    pathMode: 'site-root',
    dangerous: true,
    schema: {
      path: z.string().min(1).max(512),
      data: z.string().max(2 * 1024 * 1024),
      encoding: z.enum(['utf-8', 'gbk']).optional(),
    },
  },

  /* ---------------- 计划任务 ---------------- */
  {
    key: 'cron.list',
    title: '计划任务列表',
    group: 'cron',
    path: '/crontab',
    action: 'GetCrontab',
    base: 'cron.view',
    schema: {
      p: z.coerce.number().int().min(1).max(10000).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      search: z.string().max(128).optional(),
    },
  },
  {
    key: 'cron.add',
    title: '新建计划任务',
    group: 'cron',
    path: '/crontab',
    action: 'AddCrontab',
    base: 'cron.manage',
    dangerous: true,
    schema: {
      name: z.string().min(1).max(64),
      type: z.enum(['day', 'hour', 'minute', 'week', 'month']).optional(),
      where1: z.coerce.number().int().min(0).max(31).optional(),
      where2: z.coerce.number().int().min(0).max(23).optional(),
      sType: z.enum(['toShell', 'toUrl', 'toBackup']),
      sBody: z.string().max(4096),
      urladdress: z.string().max(512).optional(),
      save: z.coerce.number().int().min(0).max(180).optional(),
    },
  },
  {
    key: 'cron.delete',
    title: '删除计划任务',
    group: 'cron',
    path: '/crontab',
    action: 'DelCrontab',
    base: 'cron.manage',
    dangerous: true,
    schema: { id: z.coerce.number().int().min(1) },
  },

  /* ---------------- 日志 ---------------- */
  {
    key: 'log.list',
    title: '日志文件列表',
    group: 'log',
    path: '/files',
    action: 'GetDir',
    base: 'logs.view',
    fixed: { path: '/www/wwwlogs' },
    pathMode: 'site-log',
    schema: { p: z.coerce.number().int().min(1).max(10000).optional(), search: z.string().max(128).optional() },
  },

  {
    key: 'log.read',
    title: '查看日志内容',
    group: 'log',
    path: '/files',
    action: 'GetFileBody',
    base: 'logs.view',
    pathMode: 'site-log',
    schema: { path: z.string().min(1).max(512) },
  },

  /* ---------------- 安全（仅管理员） ---------------- */
  {
    key: 'security.firewall.list',
    title: '防火墙规则',
    group: 'security',
    path: '/firewall',
    action: 'GetList',
    adminOnly: true,
    schema: { p: z.coerce.number().int().min(1).max(1000).optional(), limit: z.coerce.number().int().min(1).max(500).optional() },
  },
  {
    key: 'security.ssh.summary',
    title: 'SSH 配置摘要（只读）',
    group: 'security',
    path: '/files',
    action: 'GetFileBody',
    adminOnly: true,
    fixed: { path: '/etc/ssh/sshd_config' },
  },
];

export const OP_MAP = new Map(OPS.map((o) => [o.key, o]));

export function opsForUser(user: SessionUser) {
  return OPS.filter((op) => {
    if (op.adminOnly) return user.role === 'admin';
    if (!op.base) return true;
    return resolveScope(user.role, user.extraPerms, op.base) !== null;
  }).map((op) => ({ key: op.key, title: op.title, group: op.group, dangerous: !!op.dangerous }));
}

/* ---------------- 路径守卫 ---------------- */

function normalize(p: string): string {
  const n = path.posix.normalize(p.replace(/\\/g, '/'));
  if (!n.startsWith('/')) throw badRequest('路径必须以 / 开头');
  if (n.includes('..')) throw forbidden('路径非法');
  return n;
}

function assertPathAllowed(user: SessionUser, scope: Scope, rawPath: string, mode: OpDef['pathMode']) {
  const p = normalize(rawPath);
  if (scope === 'all') return p;

  const sites = ownedNames('site', user.id);
  if (mode === 'site-log') {
    const base = p.split('/').pop() ?? '';
    if (!sites.some((s) => base.startsWith(`${s}.log`) || base.startsWith(`${s}_`))) {
      throw forbidden('只能查看自己站点的日志');
    }
    return p;
  }
  const prefix = config.files.siteRoot.replace(/\/+$/, '');
  const allowed = sites.some((s) => p === `${prefix}/${s}` || p.startsWith(`${prefix}/${s}/`));
  if (!allowed) throw forbidden('只能操作自己站点目录内的文件');
  return p;
}

/* ---------------- 执行 ---------------- */

export interface OpResult {
  ok: boolean;
  data: any;
  ms: number;
  target: string;
}

function firstArray(raw: any): any[] | null {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    for (const key of ['data', 'list', 'items']) {
      if (Array.isArray(raw[key])) return raw[key];
    }
  }
  return null;
}

export async function runOp(
  user: SessionUser,
  key: string,
  input: Record<string, unknown>,
): Promise<OpResult> {
  const op = OP_MAP.get(key);
  if (!op) throw new AppError(`未知操作：${key}`, 404, 'unknown_op');

  // 1. 权限
  let scope: Scope | null = null;
  if (op.adminOnly) {
    if (user.role !== 'admin') throw forbidden('该操作仅限超级管理员');
    scope = 'all';
  } else if (op.base) {
    scope = resolveScope(user.role, user.extraPerms, op.base);
    if (!scope) throw forbidden('没有该模块的权限');
  }

  // 2. 参数白名单校验
  let params: BtParams = { ...(op.fixed ?? {}) };
  if (op.schema) {
    const parsed = z.object(op.schema).safeParse(input ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；');
      throw badRequest(`参数不合法：${msg}`);
    }
    Object.assign(params, parsed.data as Record<string, unknown>);
  }

  // 3. 归属校验
  let target = '';
  if (op.ownerParam) {
    const name = String(params[op.ownerParam] ?? '');
    target = name;
    if (!name) throw badRequest(`缺少参数 ${op.ownerParam}`);
    if (scope === 'own' && op.ownKind) {
      const owner = ownerOf(op.ownKind, name);
      if (owner !== user.id) throw forbidden(`没有 ${name} 的权限`);
    }
  }

  // 4. 路径校验
  if (op.pathMode) {
    const raw = String(params.path ?? '');
    if (!raw) throw badRequest('缺少路径参数');
    params.path = assertPathAllowed(user, scope ?? 'own', raw, op.pathMode);
    target = target || params.path;
  }

  if (!target) {
    target = String(params.webname ?? params.name ?? params.id ?? '');
  }

  // 5. 调用面板
  let result;
  try {
    result = await bt.call(op.path, { action: op.action, ...params });
  } catch (err) {
    if (err instanceof BtError) throw err;
    throw new AppError((err as Error).message, 502, 'bt_unreachable');
  }
  const raw = result.raw;

  // 6. 列表按归属过滤
  if (scope === 'own' && op.listField && op.ownKind) {
    const arr = firstArray(raw);
    if (arr) {
      const owned = new Set(ownedNames(op.ownKind, user.id));
      const filtered = arr.filter((item) => owned.has(String(item?.[op.listField!] ?? '')));
      const out = Array.isArray(raw) ? filtered : { ...raw, data: filtered, total: filtered.length };
      return { ok: true, data: out, ms: result.ms, target };
    }
  }

  // 7. 新资源登记归属
  if (op.claimOwnershipFrom && op.ownKind && scope === 'own') {
    const name = String(params[op.claimOwnershipFrom] ?? '');
    if (name) assignOwnership(op.ownKind, name, user.id);
  }

  const ok = !(raw && typeof raw === 'object' && raw.status === false);
  return { ok, data: raw, ms: result.ms, target };
}

/** SSH 配置只返回摘要，不返回原文全文 */
export function summarizeSsh(raw: any) {
  const text: string = typeof raw === 'string' ? raw : String(raw?.data ?? raw?.msg ?? '');
  const pick = (re: RegExp) => text.match(re)?.[1]?.trim() ?? '';
  return {
    port: pick(/^\s*Port\s+(\d+)/m) || '22',
    permitRootLogin: pick(/^\s*PermitRootLogin\s+(\S+)/m) || '未显式配置',
    passwordAuth: pick(/^\s*PasswordAuthentication\s+(\S+)/m) || '未显式配置',
    pubkeyAuth: pick(/^\s*PubkeyAuthentication\s+(\S+)/m) || '未显式配置',
    lines: text.split(/\r?\n/).length,
  };
}

export function requirePerm(user: SessionUser, perm: string) {
  if (!hasPermission(user.role, user.extraPerms, perm)) throw forbidden();
}

export type { UserRow };
