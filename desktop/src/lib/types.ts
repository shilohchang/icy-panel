export interface AppConfig {
  baseUrl: string;
  insecureTls: boolean;
}

export interface Me {
  user: { id: string; username: string; displayName: string; role: 'admin' | 'ops' | 'user'; roleLabel: string };
  permissions: string[];
  menus: string[];
  menuCatalog: { key: string; label: string; icon: string; perm: string | null }[];
  ops: { key: string; title: string; group: string; dangerous: boolean }[];
  scopes: { site: 'all' | 'own' | null; database: 'all' | 'own' | null; files: 'all' | 'own' | null };
  device: { fingerprint: string; label: string; expiresAt: number; subject: string } | null;
  gateway: {
    name: string;
    origin: string;
    bt: { baseUrl: string; configured: boolean; lastOkAt: number; lastError: string | null };
    sessionMinutes: number;
  };
}

export interface DeviceStatus {
  ok: boolean;
  authorized: boolean;
  reason?: string;
  fingerprint?: string;
  label?: string;
  expiresAt?: number;
  user?: { username: string; displayName: string; role: string } | null;
  hasPasskey?: boolean;
}

export interface Site {
  id: number | string;
  name: string;
  path?: string;
  status?: string;
  ps?: string;
  domain?: string;
  php?: string;
}

export interface DatabaseItem {
  id: number | string;
  name: string;
  username?: string;
  type?: string;
  ps?: string;
}

export interface CronItem {
  id: number | string;
  name: string;
  type?: string;
  where1?: string;
  sType?: string;
  sBody?: string;
  status?: string;
}

export interface UserItem {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'ops' | 'user';
  roleLabel: string;
  status: string;
  createdAt: number;
  lastLoginAt: number | null;
  permissions: string[];
  passkeys: number;
  devices: number;
  sites: string[];
}

export interface AuditRow {
  id: number;
  ts: number;
  username: string;
  role: string;
  ip: string;
  op: string;
  target: string;
  ok: number;
  ms: number;
  detail: string;
}

export interface OpResponse<T = any> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
  ms?: number;
}

export interface Overview {
  ok: boolean;
  system: {
    os: string;
    panelVersion: string;
    uptime: string;
    cpuCores: number;
    cpuUsage: number;
    memTotal: number;
    memUsed: number;
    memUsage: number;
    load: number[] | null;
  };
  disk: { total: number; used: number; free: number; usage: number };
  network: { up: number; down: number; upTotal: number; downTotal: number };
  siteCount: number;
  errors: { total: string | null; disk: string | null; network: string | null };
}
