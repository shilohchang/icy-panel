/**
 * 浏览器演示模式：在没有 Tauri 运行时的环境下模拟网关响应，
 * 便于在不装 Rust 工具链的情况下预览界面与权限效果。
 * 真实数据全部来自网关，这里不参与生产逻辑。
 */
import type { Me } from './types';

const CATALOG = {
  'system.view': '查看服务器状态 / 资源监控',
  'site.view.own': '查看自己名下的网站',
  'site.view.all': '查看全部网站',
  'site.manage.own': '管理自己名下的网站',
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

const ROLES: Record<string, string[]> = {
  admin: Object.keys(CATALOG),
  ops: [
    'system.view', 'site.view.all', 'site.manage.all', 'database.view.all', 'database.manage.all',
    'files.all', 'cron.view', 'cron.manage', 'logs.view', 'ssl.manage', 'backup.manage', 'audit.view',
  ],
  user: [
    'system.view', 'site.view.own', 'site.manage.own', 'database.view.own', 'database.manage.own',
    'files.own', 'logs.view', 'ssl.manage',
  ],
};

type Role = 'admin' | 'ops' | 'user';

interface DemoState {
  role: Role;
  sites: any[];
  dbs: any[];
  crons: any[];
  audit: any[];
  users: any[];
  devices: any[];
}

const now = Date.now();

const state: DemoState = {
  role: (localStorage.getItem('icypanel.demoRole') as Role) || 'admin',
  sites: [
    { id: 1, name: 'blog.example.com', path: '/www/wwwroot/blog.example.com', status: '1', ps: '技术博客', domain: 'blog.example.com', php: '8.2', owner: 'zhangsan' },
    { id: 2, name: 'shop.example.com', path: '/www/wwwroot/shop.example.com', status: '1', ps: '商城前台', domain: 'shop.example.com', php: '8.2', owner: 'lisi' },
    { id: 3, name: 'api.example.com', path: '/www/wwwroot/api.example.com', status: '1', ps: '内部接口', domain: 'api.example.com', php: '8.1', owner: 'lisi' },
    { id: 4, name: 'docs.example.com', path: '/www/wwwroot/docs.example.com', status: '0', ps: '文档站（已停）', domain: 'docs.example.com', php: '8.2', owner: 'zhangsan' },
  ],
  dbs: [
    { id: 1, name: 'blog_db', username: 'blog_db', type: 'MySQL 8.0', ps: '博客库', owner: 'zhangsan' },
    { id: 2, name: 'shop_db', username: 'shop_db', type: 'MySQL 8.0', ps: '商城库', owner: 'lisi' },
    { id: 3, name: 'api_db', username: 'api_db', type: 'MariaDB 10.11', ps: '接口库', owner: 'lisi' },
  ],
  crons: [
    { id: 1, name: '每日站点备份', type: 'day', where1: '3', sType: 'toBackup', sBody: 'site', status: '1' },
    { id: 2, name: '清理 7 天前日志', type: 'day', where1: '4', sType: 'toShell', sBody: 'find /www/wwwlogs -mtime +7 -delete', status: '1' },
  ],
  audit: [
    { id: 12, ts: now - 1000 * 60 * 4, username: 'admin', role: 'admin', ip: '10.8.0.2', op: 'auth.desktop.approve', target: 'b7f3c9e2a41d', ok: 1, ms: 0, detail: '' },
    { id: 11, ts: now - 1000 * 60 * 6, username: 'zhangsan', role: 'user', ip: '10.8.0.31', op: 'site.add', target: 'blog.example.com', ok: 1, ms: 812, detail: '高危操作' },
    { id: 10, ts: now - 1000 * 60 * 9, username: 'zhangsan', role: 'user', ip: '10.8.0.31', op: 'site.delete', target: 'shop.example.com', ok: 0, ms: 1, detail: '没有 shop.example.com 的权限' },
    { id: 9, ts: now - 1000 * 60 * 15, username: 'lisi', role: 'user', ip: '10.8.0.44', op: 'auth.login', target: '', ok: 1, ms: 0, detail: '' },
    { id: 8, ts: now - 1000 * 60 * 40, username: 'admin', role: 'admin', ip: '10.8.0.2', op: 'device.revoke', target: 'a19c44f0be22', ok: 1, ms: 0, detail: '' },
    { id: 7, ts: now - 1000 * 60 * 55, username: 'ops1', role: 'ops', ip: '10.8.0.9', op: 'security.firewall.list', target: '', ok: 0, ms: 1, detail: '该操作仅限超级管理员' },
  ],
  users: [
    { id: 'u1', username: 'admin', displayName: '超级管理员', role: 'admin', status: 'active', createdAt: now - 86400000 * 30, lastLoginAt: now - 600000, passkeys: 1, devices: 1, sites: [] },
    { id: 'u2', username: 'ops1', displayName: '运维小李', role: 'ops', status: 'active', createdAt: now - 86400000 * 20, lastLoginAt: now - 3600000, passkeys: 1, devices: 2, sites: [] },
    { id: 'u3', username: 'zhangsan', displayName: '张三', role: 'user', status: 'active', createdAt: now - 86400000 * 12, lastLoginAt: now - 900000, passkeys: 1, devices: 1, sites: ['blog.example.com', 'docs.example.com'] },
    { id: 'u4', username: 'lisi', displayName: '李四', role: 'user', status: 'disabled', createdAt: now - 86400000 * 8, lastLoginAt: now - 86400000 * 3, passkeys: 0, devices: 1, sites: ['shop.example.com', 'api.example.com'] },
  ],
  devices: [
    { id: 'd1', username: 'admin', label: 'admin-workstation', fingerprint: 'b7f3c9e2a41d8c05', expiresAt: now + 86400000 * 340, revoked: false, createdAt: now - 86400000 * 25, lastSeenAt: now - 600000 },
    { id: 'd2', username: 'zhangsan', label: 'zhangsan-laptop', fingerprint: '5e1a77bb03cd9e42', expiresAt: now + 86400000 * 355, revoked: false, createdAt: now - 86400000 * 10, lastSeenAt: now - 900000 },
    { id: 'd3', username: 'lisi', label: 'lisi-旧电脑', fingerprint: 'a19c44f0be2271d8', expiresAt: now + 86400000 * 20, revoked: true, createdAt: now - 86400000 * 300, lastSeenAt: now - 86400000 * 40 },
  ],
};

const menus = [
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

const own = (role: Role) => (role === 'user' ? 'zhangsan' : null);

// 演示用的归属表：site:nama -> userId
const demoOwners: Record<string, string> = {
  'site:blog.example.com': 'u3',
  'site:docs.example.com': 'u3',
  'site:shop.example.com': 'u4',
  'database:blog_db': 'u3',
};

function perms(role: Role) {
  return ROLES[role];
}
function has(role: Role, perm: string) {
  const list = perms(role);
  if (list.includes(perm)) return true;
  if (perm.endsWith('.own')) return list.includes(perm.replace(/\.own$/, '.all'));
  return false;
}
const deny = (message = '没有权限执行该操作') => ({ ok: false, error: { code: 'forbidden', message } });

export const demoBridge = {
  setBound(on: boolean) {
    if (on) localStorage.setItem('icypanel.demoBound', '1');
    else localStorage.removeItem('icypanel.demoBound');
  },
  setSession(on: boolean) {
    if (on) localStorage.setItem('icypanel.demoSession', '1');
    else localStorage.removeItem('icypanel.demoSession');
  },
  hasSession() {
    return localStorage.getItem('icypanel.demoSession') === '1';
  },
  setRole(role: Role) {
    state.role = role;
    localStorage.setItem('icypanel.demoRole', role);
  },
  getRole(): Role {
    return state.role;
  },

  async configGet() {
    return { baseUrl: 'https://panel.example.com:8443', insecureTls: false };
  },
  async configSet() {
    return { ok: true };
  },

  async deviceStatus() {
    if (localStorage.getItem('icypanel.demoBound') !== '1') {
      return { ok: true, authorized: false, reason: '未提供客户端证书' };
    }
    return {
      ok: true,
      authorized: true,
      fingerprint: '5e1a77bb03cd9e42c8f0d1e9b6a3f5c2d7e8b1a4c6d9f0e3b2a5c8d1e4f7a0b3',
      label: 'demo-device',
      expiresAt: now + 86400000 * 355,
      user: {
        username: state.role === 'user' ? 'zhangsan' : state.role === 'ops' ? 'ops1' : 'admin',
        displayName: state.role === 'user' ? '张三' : state.role === 'ops' ? '运维小李' : '系统管理员',
        role: state.role,
      },
      hasPasskey: true,
    };
  },

  async beginLogin() {
    return { ok: false, error: { message: '演示模式无需登录，请直接进入控制台' } };
  },
  async activateStart(code: string) {
    return {
      ok: true,
      ticket: 'demo-ticket',
      claimSecret: 'demo-secret',
      username: 'zhangsan',
      displayName: '张三',
      hasPasskey: true,
      expiresIn: 180,
      qrUrl: `https://panel.example.com:8443/auth?activate=demo-ticket`,
    };
  },
  async activatePoll() {
    // 演示模式保持等待状态，便于观察二维码弹窗
    return { ok: true, status: 'pending' };
  },
  async pollLogin() {
    return { ok: true, status: 'approved' };
  },
  async enroll() {
    return { ok: true, fingerprint: 'demo', regUrl: '' };
  },
  async logout() {
    return { ok: true };
  },

  async api(method: string, rawPath: string, body?: any): Promise<any> {
    const role = state.role;
    const path = rawPath.split('?')[0];
    await new Promise((r) => setTimeout(r, 120));

    if (path === '/api/me' && !this.hasSession()) {
      return { ok: false, error: { code: 'unauthorized', message: '未登录（演示模式）' } };
    }

    if (path === '/api/me') {
      const me: Me = {
        user: {
          id: role === 'admin' ? 'u1' : role === 'ops' ? 'u2' : 'u3',
          username: role === 'admin' ? 'admin' : role === 'ops' ? 'ops1' : 'zhangsan',
          displayName: role === 'admin' ? '系统管理员' : role === 'ops' ? '运维小李' : '张三',
          role,
          roleLabel: role === 'admin' ? '超级管理员' : role === 'ops' ? '运维' : '站点用户',
        },
        permissions: perms(role),
        menus: menus.filter((m) => !m.perm || has(role, m.perm)).map((m) => m.key),
        menuCatalog: menus,
        ops: [],
        scopes: {
          site: role === 'user' ? 'own' : 'all',
          database: role === 'user' ? 'own' : 'all',
          files: role === 'admin' || role === 'ops' ? 'all' : 'own',
        },
        device: {
          fingerprint: '5e1a77bb03cd9e42c8f0d1e9b6a3f5c2d7e8b1a4c6d9f0e3b2a5c8d1e4f7a0b3',
          label: 'demo-device',
          expiresAt: now + 86400000 * 355,
          subject: 'CN=admin.demo, O=IcyPanel',
        },
        gateway: {
          name: 'IcyPanel',
          origin: 'https://panel.example.com:8443',
          bt: { baseUrl: 'http://127.0.0.1:8888', configured: true, lastOkAt: now - 20000, lastError: null },
          sessionMinutes: 480,
        },
      };
      return { ok: true, ...me };
    }

    if (path === '/api/overview') {
      if (!has(role, 'system.view')) return deny();
      return {
        ok: true,
        system: {
          os: 'Ubuntu 22.04.4 LTS', panelVersion: '9.2.0', uptime: '12 天 3 小时',
          cpuCores: 8, cpuUsage: 12.5, memTotal: 16384, memUsed: 6240, memUsage: 38,
          load: [0.42, 0.55, 0.61],
        },
        disk: { total: 100, used: 42.6, free: 57.4, usage: 42.6 },
        network: { up: 1.24, down: 3.87, upTotal: 1024.5, downTotal: 8456.2 },
        siteCount: own(role) ? state.sites.filter((s) => s.owner === own(role)).length : state.sites.length,
        errors: { total: null, disk: null, network: null },
      };
    }

    if (path === '/api/op/site.list') {
      if (!has(role, 'site.view.own')) return deny();
      const list = own(role) ? state.sites.filter((s) => s.owner === own(role)) : state.sites;
      return { ok: true, data: { data: list, page: `共 ${list.length} 条` } };
    }
    if (path === '/api/op/site.add') {
      if (!has(role, 'site.manage.own')) return deny();
      const name = body?.webname;
      if (!name) return { ok: false, error: { message: '缺少站点名' } };
      if (state.sites.some((s) => s.name === name)) return { ok: false, data: { status: false, msg: '站点已存在' } };
      state.sites.push({
        id: state.sites.length + 1, name, path: body.path || `/www/wwwroot/${name}`, status: '1',
        ps: body.ps || '', domain: name, php: '8.2', owner: own(role) || 'admin',
      });
      return { ok: true, data: { status: true } };
    }
    if (path === '/api/op/site.delete') {
      if (!has(role, 'site.manage.own')) return deny();
      const target = state.sites.find((s) => s.name === body?.webname);
      if (!target) return { ok: false, error: { message: '站点不存在' } };
      if (own(role) && target.owner !== own(role)) return deny(`没有 ${target.name} 的权限`);
      state.sites = state.sites.filter((s) => s.name !== body.webname);
      return { ok: true, data: { status: true } };
    }
    if (path === '/api/op/site.start' || path === '/api/op/site.stop') {
      if (!has(role, 'site.manage.own')) return deny();
      const target = state.sites.find((s) => s.name === body?.name);
      if (!target) return { ok: false, error: { message: '站点不存在' } };
      if (own(role) && target.owner !== own(role)) return deny(`没有 ${target.name} 的权限`);
      target.status = path.endsWith('start') ? '1' : '0';
      return { ok: true, data: { status: true } };
    }

    if (path === '/api/op/database.list') {
      if (!has(role, 'database.view.own')) return deny();
      const list = own(role) ? state.dbs.filter((d) => d.owner === own(role)) : state.dbs;
      return { ok: true, data: { data: list } };
    }
    if (path === '/api/op/database.add') {
      if (!has(role, 'database.manage.own')) return deny();
      state.dbs.push({ id: state.dbs.length + 1, name: body.name, username: body.db_user, type: 'MySQL 8.0', ps: body.ps || '', owner: own(role) || 'admin' });
      return { ok: true, data: { status: true } };
    }
    if (path === '/api/op/database.delete') {
      if (!has(role, 'database.manage.own')) return deny();
      const target = state.dbs.find((d) => d.name === body?.name);
      if (target && own(role) && target.owner !== own(role)) return deny(`没有 ${target.name} 的权限`);
      state.dbs = state.dbs.filter((d) => d.name !== body?.name);
      return { ok: true, data: { status: true } };
    }

    if (path === '/api/op/file.list') {
      if (!has(role, 'files.own')) return deny();
      return {
        ok: true,
        data: {
          path: body?.path || '/www/wwwroot/blog.example.com',
          dirs: [{ name: 'runtime', path: '/www/wwwroot/blog.example.com/runtime' }],
          files: [
            { name: 'index.php', path: '/www/wwwroot/blog.example.com/index.php', size: 2048, mtime: now / 1000 },
            { name: '.env', path: '/www/wwwroot/blog.example.com/.env', size: 312, mtime: now / 1000 },
            { name: 'nginx.conf', path: '/www/wwwroot/blog.example.com/nginx.conf', size: 640, mtime: now / 1000 },
          ],
        },
      };
    }
    if (path === '/api/op/file.read') {
      if (!has(role, 'files.own')) return deny();
      return { ok: true, data: { data: `<?php\n// ${body?.path}\n// 演示模式的示例内容\ndefine('APP_ENV', 'production');\n\necho "hello icypanel";\n` } };
    }
    if (path === '/api/op/file.save') {
      if (!has(role, 'files.own')) return deny();
      return { ok: true, data: { status: true } };
    }

    if (path === '/api/op/cron.list') {
      if (!has(role, 'cron.view')) return deny();
      return { ok: true, data: { data: state.crons } };
    }
    if (path === '/api/op/cron.delete') {
      if (!has(role, 'cron.manage')) return deny();
      state.crons = state.crons.filter((c) => Number(c.id) !== Number(body?.id));
      return { ok: true, data: { status: true } };
    }

    if (path === '/api/op/log.list') {
      if (!has(role, 'logs.view')) return deny();
      const files = [
        { name: 'blog.example.com.log', path: '/www/wwwlogs/blog.example.com.log', size: 20480, mtime: now / 1000 },
        { name: 'shop.example.com.log', path: '/www/wwwlogs/shop.example.com.log', size: 8192, mtime: now / 1000 },
        { name: 'api.example.com.log', path: '/www/wwwlogs/api.example.com.log', size: 4096, mtime: now / 1000 },
      ];
      const filtered = own(role) ? files.filter((f) => state.sites.some((s) => s.owner === own(role) && f.name.startsWith(s.name))) : files;
      return { ok: true, data: { path: '/www/wwwlogs', dirs: [], files: filtered } };
    }

    if (path === '/api/op/log.read') {
      if (!has(role, 'logs.view')) return deny();
      return {
        ok: true,
        data: {
          data: [
            '10.8.0.31 - - [01/Dec/2026:09:41:02 +0800] "GET /index.php HTTP/1.1" 200 5123 "-" "Mozilla/5.0"',
            '10.8.0.31 - - [01/Dec/2026:09:41:05 +0800] "GET /static/app.js HTTP/1.1" 304 0 "-" "Mozilla/5.0"',
            '10.8.0.44 - - [01/Dec/2026:09:42:11 +0800] "POST /api/login HTTP/1.1" 401 132 "-" "curl/8.4.0"',
            '10.8.0.44 - - [01/Dec/2026:09:42:19 +0800] "POST /api/login HTTP/1.1" 200 842 "-" "curl/8.4.0"',
          ].join('\n'),
        },
      };
    }

    if (path === '/api/ownership') {
      if (method === 'POST') {
        const { kind, name, userId } = body ?? {};
        const key = `${kind}:${name}`;
        if (!userId || userId === '__none__') delete demoOwners[key];
        else demoOwners[key] = userId;
        return { ok: true };
      }
      const sites: any[] = [];
      const databases: any[] = [];
      for (const [k, v] of Object.entries(demoOwners)) {
        const [kind, name] = k.split(':');
        const username = state.users.find((u) => u.id === v)?.username ?? '-';
        if (kind === 'site') sites.push({ name, userId: v, username });
        else databases.push({ name, userId: v, username });
      }
      return { ok: true, sites, databases };
    }

    if (path === '/api/users') {
      if (!has(role, 'user.manage')) return deny();
      return {
        ok: true,
        users: state.users.map((u) => ({ ...u, roleLabel: u.role === 'admin' ? '超级管理员' : u.role === 'ops' ? '运维' : '站点用户' })),
        permissionCatalog: CATALOG,
      };
    }
    if (path === '/api/devices') {
      return { ok: true, devices: state.devices };
    }
    if (path === '/api/audit') {
      if (!has(role, 'audit.view')) return deny();
      return { ok: true, rows: own(role) ? state.audit.filter((a) => a.username === own(role)) : state.audit };
    }
    if (path === '/api/permissions') {
      return { ok: true, catalog: CATALOG, roles: { admin: '超级管理员', ops: '运维', user: '站点用户' } };
    }
    if (path === '/api/ssh-summary') {
      if (role !== 'admin') return deny('仅超级管理员可查看');
      return { ok: true, data: { port: '22022', permitRootLogin: 'no', passwordAuth: 'no', pubkeyAuth: 'yes', lines: 214 } };
    }
    if (path === '/api/op/security.firewall.list') {
      if (role !== 'admin') return deny('该操作仅限超级管理员');
      return {
        ok: true,
        data: {
          data: [
            { id: 1, port: '22', ps: 'SSH', types: 'accept', address: '10.8.0.0/24' },
            { id: 2, port: '80,443', ps: 'Web', types: 'accept', address: 'all' },
            { id: 3, port: '8888', ps: '面板', types: 'accept', address: '127.0.0.1' },
            { id: 4, port: '8443', ps: 'IcyPanel 网关', types: 'accept', address: 'all' },
          ],
        },
      };
    }

    if (method === 'POST' && (path === '/api/users' || path === '/api/invites')) {
      return { ok: true, id: 'u-new', invite: 'demo-invite-code-7f3a' };
    }
    if (method === 'PATCH' || method === 'DELETE') {
      return { ok: true };
    }
    return { ok: false, error: { code: 'not_implemented', message: `演示模式未实现：${path}` } };
  },
};
