import { DatabaseSync, type StatementSync } from 'node:sqlite';
import path from 'node:path';
import { config } from './config.js';

const dbFile = path.join(config.dataDir, 'icypanel.db');
export const db = new DatabaseSync(dbFile);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

const cache = new Map<string, StatementSync>();
function stmt(sql: string): StatementSync {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export function one<T = any>(sql: string, ...params: unknown[]): T | undefined {
  return stmt(sql).get(...(params as any[])) as T | undefined;
}
export function all<T = any>(sql: string, ...params: unknown[]): T[] {
  return stmt(sql).all(...(params as any[])) as T[];
}
export function run(sql: string, ...params: unknown[]): void {
  stmt(sql).run(...(params as any[]));
}

export function migrate() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    display_name  TEXT NOT NULL DEFAULT '',
    role          TEXT NOT NULL DEFAULT 'user',
    status        TEXT NOT NULL DEFAULT 'active',
    extra_perms   TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL,
    last_login_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS credentials (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cred_id     TEXT NOT NULL UNIQUE,
    public_key  TEXT NOT NULL,
    counter     INTEGER NOT NULL DEFAULT 0,
    transports  TEXT NOT NULL DEFAULT '',
    label       TEXT NOT NULL DEFAULT '通行密钥',
    created_at  INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_cred_user ON credentials(user_id);

  CREATE TABLE IF NOT EXISTS devices (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL UNIQUE,
    serial      TEXT NOT NULL DEFAULT '',
    subject     TEXT NOT NULL DEFAULT '',
    label       TEXT NOT NULL DEFAULT '',
    expires_at  INTEGER NOT NULL DEFAULT 0,
    revoked     INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    last_seen_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_dev_user ON devices(user_id);

  CREATE TABLE IF NOT EXISTS site_owner (
    site_name  TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS db_owner (
    db_name    TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id          TEXT PRIMARY KEY,
    ticket      TEXT NOT NULL UNIQUE,
    kind        TEXT NOT NULL DEFAULT 'login',
    fingerprint TEXT NOT NULL DEFAULT '',
    user_id     TEXT,
    status      TEXT NOT NULL DEFAULT 'pending',
    token       TEXT NOT NULL DEFAULT '',
    claim_hash  TEXT NOT NULL DEFAULT '',
    payload     TEXT NOT NULL DEFAULT '',
    ip          TEXT NOT NULL DEFAULT '',
    expires_at  INTEGER NOT NULL,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invites (
    code       TEXT PRIMARY KEY,
    username   TEXT NOT NULL DEFAULT '',
    role       TEXT NOT NULL DEFAULT 'user',
    note       TEXT NOT NULL DEFAULT '',
    max_uses   INTEGER NOT NULL DEFAULT 1,
    uses       INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       INTEGER NOT NULL,
    user_id  TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    role     TEXT NOT NULL DEFAULT '',
    ip       TEXT NOT NULL DEFAULT '',
    op       TEXT NOT NULL DEFAULT '',
    target   TEXT NOT NULL DEFAULT '',
    ok       INTEGER NOT NULL DEFAULT 1,
    ms       INTEGER NOT NULL DEFAULT 0,
    detail   TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_user ON audit(user_id, ts DESC);

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );
  `);

  // 兼容旧库：逐列补齐（node:sqlite 不支持 IF NOT EXISTS 加列）
  ensureColumn('tickets', 'kind', "TEXT NOT NULL DEFAULT 'login'");
  ensureColumn('tickets', 'claim_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('tickets', 'payload', "TEXT NOT NULL DEFAULT ''");
  // 设备绑定的来源 IP（扫码绑定新设备时要展示旧设备信息）
  ensureColumn('devices', 'ip', "TEXT NOT NULL DEFAULT ''");

  // 首次启动：创建默认管理员占位（尚无通行密钥，需用一次性邀请码注册）
  const hasAdmin = one<{ c: number }>('SELECT COUNT(*) AS c FROM users WHERE role = ?', 'admin');
  if (!hasAdmin || hasAdmin.c === 0) {
    const now = Date.now();
    run(
      'INSERT INTO users (id, username, display_name, role, status, extra_perms, created_at) VALUES (?,?,?,?,?,?,?)',
      crypto.randomUUID(),
      'admin',
      '超级管理员',
      'admin',
      'active',
      '',
      now,
    );
  }
}

function ensureColumn(table: string, column: string, ddl: string) {
  const cols = all<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

export function setSetting(key: string, value: string) {
  run('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
export function getSetting(key: string): string | undefined {
  return one<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value;
}
