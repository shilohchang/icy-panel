import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

/** gateway 根目录（源码态 = gateway/src/..，编译态 = gateway/dist/..） */
export const ROOT = path.resolve(import.meta.dirname, '..');
export const REPO = path.resolve(ROOT, '..');

/** 轻量 .env 读取，避免额外依赖 */
function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadEnvFile(path.join(ROOT, '.env'));

function str(key: string, fallback = ''): string {
  const v = process.env[key];
  return v === undefined || v === '' ? fallback : v;
}
function num(key: string, fallback: number): number {
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
function bool(key: string, fallback: boolean): boolean {
  const v = str(key).toLowerCase();
  if (!v) return fallback;
  return v === '1' || v === 'true' || v === 'yes';
}

const dataDir = path.resolve(ROOT, str('ICYPANEL_DATA_DIR', '../data'));
const pkiDir = path.resolve(REPO, str('ICYPANEL_PKI_DIR', 'pki'));
for (const dir of [dataDir]) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

/** JWT 密钥：优先环境变量，否则落地到 data/jwt.secret（0600） */
function resolveJwtSecret(): string {
  const fromEnv = str('ICYPANEL_JWT_SECRET');
  if (fromEnv) return fromEnv;
  const file = path.join(dataDir, 'jwt.secret');
  if (existsSync(file)) {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(file, secret, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows 上忽略 */
  }
  return secret;
}

export const config = {
  root: ROOT,
  repo: REPO,
  dataDir,
  pkiDir,

  host: str('ICYPANEL_HOST', '0.0.0.0'),
  port: num('ICYPANEL_PORT', 8443),

  /** 网关自身对外身份 */
  serverName: str('ICYPANEL_NAME', 'IcyPanel'),

  tls: {
    cert: path.resolve(ROOT, str('ICYPANEL_TLS_CERT', '../pki/server/server.crt')),
    key: path.resolve(ROOT, str('ICYPANEL_TLS_KEY', '../pki/server/server.key')),
    /** 客户端证书校验用根 CA */
    ca: path.resolve(ROOT, str('ICYPANEL_CLIENT_CA', '../pki/ca/client-ca.crt')),
  },

  /** 宝塔面板 */
  bt: {
    baseUrl: str('BT_URL', 'http://127.0.0.1:8888').replace(/\/+$/, ''),
    /** 面板设置 → API 接口 → 接口密钥 */
    apiSk: str('BT_API_SK'),
    /** 面板走自签名证书时置 true（仅建议用于 127.0.0.1 回环） */
    insecure: bool('BT_INSECURE', false),
    timeoutMs: num('BT_TIMEOUT_MS', 20000),
    /**
     * 与面板同机部署时，直接调用面板自己的 Python 接口（deploy/bt-bridge.py），
     * 绕开 9.x/11.x 的 HTTP 登录门禁（回环地址与非浏览器 UA 会被伪装成 404）。
     * 留空则走 HTTP API。
     */
    bridge: str('BT_BRIDGE', ''),
    /** 运行桥接脚本的解释器（面板自带的 Python 环境） */
    python: str('BT_PYTHON', '/www/server/panel/pyenv/bin/python'),
    /** 面板根地址是否为 https */
    get isHttps() {
      return this.baseUrl.startsWith('https://');
    },
  },

  webauthn: {
    rpName: str('ICYPANEL_RP_NAME', 'IcyPanel'),
    /** 必须是证书域名，不能带端口 */
    rpId: str('ICYPANEL_RP_ID', 'localhost'),
    /** 浏览器访问通行密钥页面的源，必须与 rpId 同域 */
    origin: str('ICYPANEL_ORIGIN', `https://localhost:${num('ICYPANEL_PORT', 8443)}`),
  },

  /**
   * Windows Hello 确认页的临时端口：
   * 每张登录票据单独开一个随机端口的一次性页面，票据用掉或超时即关。
   * 关闭后页面退回 origin 上的固定端口。
   */
  hello: {
    enabled: bool('ICYPANEL_HELLO_PORT', true),
    /** 随机端口范围，记得在安全组/防火墙放行这一段 */
    range: str('ICYPANEL_HELLO_PORT_RANGE', '30000-39999'),
  },

  /**
   * 根路径伪装地址：访问 https://域名:端口/ 会 302 到这里，
   * 免得端口被扫到就直接暴露「这是个管理网关」。留空则跳回 /auth。
   */
  decoy: str('ICYPANEL_DECOY_URL', 'https://www.bilibili.com/video/BV1GJ411x7h7'),

  auth: {
    jwtSecret: resolveJwtSecret(),
    /** 会话有效期（分钟） */
    sessionMinutes: num('ICYPANEL_SESSION_MINUTES', 480),
    /** 桌面端登录票据有效期（秒） */
    ticketSeconds: num('ICYPANEL_TICKET_SECONDS', 180),
    /** 客户端证书有效期（天） */
    certDays: num('ICYPANEL_CERT_DAYS', 365),
  },

  /** 只在这些状态下才允许对外提供注册（= 分配设备证书） */
  enroll: {
    /** 关闭后仅允许管理员在网关侧签发证书 */
    enabled: bool('ICYPANEL_ENROLL', true),
  },

  /** 文件浏览允许的根路径（空 = 站点根目录） */
  files: {
    /** 普通用户只能在这些前缀下操作 */
    siteRoot: str('ICYPANEL_SITE_ROOT', '/www/wwwroot'),
  },
} as const;

export function assertRuntimeConfig() {
  const problems: string[] = [];
  if (!existsSync(config.tls.cert)) problems.push(`缺少服务端证书：${config.tls.cert}`);
  if (!existsSync(config.tls.key)) problems.push(`缺少服务端私钥：${config.tls.key}`);
  if (!existsSync(config.tls.ca)) problems.push(`缺少客户端根 CA：${config.tls.ca}`);
  if (!config.bt.apiSk && !config.bt.bridge) {
    problems.push('缺少 BT_API_SK（面板 → 设置 → API 接口 → 接口密钥），或配置 BT_BRIDGE 使用本地桥接');
  }
  if (config.bt.bridge && !existsSync(config.bt.bridge)) {
    problems.push(`BT_BRIDGE 指向的桥接脚本不存在：${config.bt.bridge}`);
  }
  return problems;
}
