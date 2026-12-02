/**
 * 权限模型
 *
 * 设计要点：权限在服务端强制生效，客户端菜单只是按 `/api/me` 返回的权限位渲染。
 * 越权请求根本无法到达宝塔面板，因此"隐藏菜单"只是体验层，不是安全层。
 */

export type Role = 'admin' | 'ops' | 'user';

export const ROLE_LABEL: Record<Role, string> = {
  admin: '超级管理员',
  ops: '运维',
  user: '站点用户',
};

/** 全部权限点及中文说明（同时用于管理端展示权限矩阵） */
export const PERMISSION_CATALOG: Record<string, string> = {
  'system.view': '查看服务器状态 / 资源监控',
  'site.view.own': '查看自己名下的网站',
  'site.view.all': '查看全部网站',
  'site.manage.own': '管理自己名下的网站（创建/启停/删除/SSL）',
  'site.manage.all': '管理全部网站',
  'database.view.own': '查看自己名下的数据库',
  'database.view.all': '查看全部数据库',
  'database.manage.own': '管理自己名下的数据库',
  'database.manage.all': '管理全部数据库',
  'files.own': '浏览/编辑自己站点目录内的文件',
  'files.all': '浏览/编辑服务器全部文件',
  'cron.view': '查看计划任务',
  'cron.manage': '新建/删除计划任务',
  'logs.view': '查看运行日志',
  'ssl.manage': '申请/部署 SSL 证书',
  'backup.manage': '备份与恢复',
  'firewall.manage': '防火墙与端口管理（高危）',
  'ssh.manage': 'SSH 服务与密钥管理（高危）',
  'panel.config': '修改面板 / 网关配置（高危）',
  'user.manage': '用户与设备证书管理',
  'audit.view': '查看审计日志',
};

const ALL = Object.keys(PERMISSION_CATALOG);

export const ROLE_PERMISSIONS: Record<Role, string[]> = {
  admin: ALL,
  ops: [
    'system.view',
    'site.view.all',
    'site.manage.all',
    'database.view.all',
    'database.manage.all',
    'files.all',
    'cron.view',
    'cron.manage',
    'logs.view',
    'ssl.manage',
    'backup.manage',
    'audit.view',
  ],
  user: [
    'system.view',
    'site.view.own',
    'site.manage.own',
    'database.view.own',
    'database.manage.own',
    'files.own',
    'logs.view',
    'ssl.manage',
  ],
};

export function permissionsOf(role: Role, extra: string[] = []): string[] {
  const base = ROLE_PERMISSIONS[role] ?? [];
  return [...new Set([...base, ...extra])].sort();
}

export function hasPermission(role: Role, extra: string[], perm: string): boolean {
  const list = permissionsOf(role, extra);
  if (list.includes(perm)) return true;
  // x.all 隐含 x.own
  if (perm.endsWith('.own')) {
    return list.includes(perm.replace(/\.own$/, '.all'));
  }
  return false;
}

export type Scope = 'all' | 'own';

/**
 * 把基础权限（如 site.view）解析成数据范围。
 * - `x.all` → 全量
 * - `x.own` → 仅自己（`x.all` 隐含 `x.own`）
 * - 扁平权限本身（如 system.view、cron.view）→ 视为全量
 * 返回 null 表示无权限。
 */
export function resolveScope(role: Role, extra: string[], base: string): Scope | null {
  const list = permissionsOf(role, extra);
  if (list.includes(`${base}.all`)) return 'all';
  if (list.includes(`${base}.own`)) return 'own';
  if (list.includes(base)) return 'all';
  return null;
}

/** 客户端菜单定义：perm 为空表示登录即可见 */
export interface MenuDef {
  key: string;
  label: string;
  icon: string;
  perm: string | null;
}

export const MENUS: MenuDef[] = [
  { key: 'dashboard', label: '概览', icon: 'gauge', perm: 'system.view' },
  { key: 'sites', label: '网站', icon: 'globe', perm: 'site.view.own' },
  { key: 'databases', label: '数据库', icon: 'database', perm: 'database.view.own' },
  { key: 'files', label: '文件', icon: 'folder', perm: 'files.own' },
  { key: 'cron', label: '计划任务', icon: 'clock', perm: 'cron.view' },
  { key: 'logs', label: '日志', icon: 'scroll', perm: 'logs.view' },
  { key: 'users', label: '用户与设备', icon: 'users', perm: 'user.manage' },
  { key: 'audit', label: '审计日志', icon: 'shield', perm: 'audit.view' },
  { key: 'advanced', label: '安全与系统', icon: 'sliders', perm: 'firewall.manage' },
];

/** 按权限过滤菜单（服务端下发，客户端只渲染） */
export function visibleMenus(role: Role, extra: string[]): string[] {
  return MENUS.filter((m) => !m.perm || hasPermission(role, extra, m.perm)).map((m) => m.key);
}
