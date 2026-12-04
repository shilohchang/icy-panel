import { all, one, run } from './db.js';
import type { Role } from './permissions.js';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  status: 'active' | 'disabled';
  extra_perms: string;
  created_at: number;
  last_login_at: number | null;
}

export interface DeviceRow {
  id: string;
  user_id: string;
  fingerprint: string;
  serial: string;
  subject: string;
  label: string;
  expires_at: number;
  revoked: number;
  created_at: number;
  last_seen_at: number | null;
  /** 绑定时来源 IP（旧库可能为空） */
  ip: string;
}

export interface CredentialRow {
  id: string;
  user_id: string;
  cred_id: string;
  public_key: string;
  counter: number;
  transports: string;
  label: string;
  created_at: number;
  last_used_at: number | null;
}

/* ---------------- users ---------------- */

export const findUserByName = (username: string) =>
  one<UserRow>('SELECT * FROM users WHERE username = ?', username);
export const findUserById = (id: string) => one<UserRow>('SELECT * FROM users WHERE id = ?', id);
export const listUsers = () =>
  all<UserRow>('SELECT * FROM users ORDER BY created_at ASC');
export const createUser = (u: {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  extraPerms?: string;
}) =>
  run(
    'INSERT INTO users (id, username, display_name, role, status, extra_perms, created_at) VALUES (?,?,?,?,?,?,?)',
    u.id,
    u.username,
    u.displayName,
    u.role,
    'active',
    u.extraPerms ?? '',
    Date.now(),
  );
export const updateUserRole = (id: string, role: Role) =>
  run('UPDATE users SET role = ? WHERE id = ?', role, id);
export const setUserStatus = (id: string, status: string) =>
  run('UPDATE users SET status = ? WHERE id = ?', status, id);
export const touchLogin = (id: string) =>
  run('UPDATE users SET last_login_at = ? WHERE id = ?', Date.now(), id);
export const deleteUser = (id: string) => run('DELETE FROM users WHERE id = ?', id);

/* ---------------- credentials ---------------- */

export const credentialsOfUser = (userId: string) =>
  all<CredentialRow>('SELECT * FROM credentials WHERE user_id = ?', userId);
export const findCredentialById = (credId: string) =>
  one<CredentialRow>('SELECT * FROM credentials WHERE cred_id = ?', credId);
export const addCredential = (c: {
  id: string;
  userId: string;
  credId: string;
  publicKey: string;
  counter: number;
  transports: string;
  label: string;
}) =>
  run(
    'INSERT INTO credentials (id, user_id, cred_id, public_key, counter, transports, label, created_at) VALUES (?,?,?,?,?,?,?,?)',
    c.id,
    c.userId,
    c.credId,
    c.publicKey,
    c.counter,
    c.transports,
    c.label,
    Date.now(),
  );
export const bumpCredentialCounter = (credId: string, counter: number) =>
  run('UPDATE credentials SET counter = ?, last_used_at = ? WHERE cred_id = ?', counter, Date.now(), credId);
export const deleteCredential = (id: string) => run('DELETE FROM credentials WHERE id = ?', id);

/* ---------------- devices ---------------- */

export const deviceByFingerprint = (fp: string) =>
  one<DeviceRow>('SELECT * FROM devices WHERE fingerprint = ?', fp);
export const devicesOfUser = (userId: string) =>
  all<DeviceRow>('SELECT * FROM devices WHERE user_id = ? ORDER BY created_at DESC', userId);
export const addDevice = (d: {
  id: string;
  userId: string;
  fingerprint: string;
  serial: string;
  subject: string;
  label: string;
  expiresAt: number;
  ip?: string;
}) =>
  run(
    'INSERT INTO devices (id, user_id, fingerprint, serial, subject, label, expires_at, revoked, created_at, ip) VALUES (?,?,?,?,?,?,?,0,?,?)',
    d.id,
    d.userId,
    d.fingerprint,
    d.serial,
    d.subject,
    d.label,
    d.expiresAt,
    Date.now(),
    d.ip ?? '',
  );
export const revokeDevice = (id: string) => run('UPDATE devices SET revoked = 1 WHERE id = ?', id);
export const touchDevice = (fingerprint: string) =>
  run('UPDATE devices SET last_seen_at = ? WHERE fingerprint = ?', Date.now(), fingerprint);

/* ---------------- 资源归属 ---------------- */

export type OwnedKind = 'site' | 'database';
const ownerTable: Record<OwnedKind, string> = { site: 'site_owner', database: 'db_owner' };
const ownerCol: Record<OwnedKind, string> = { site: 'site_name', database: 'db_name' };

export const assignOwnership = (kind: OwnedKind, name: string, userId: string) =>
  run(
    `INSERT INTO ${ownerTable[kind]} (${ownerCol[kind]}, user_id, created_at) VALUES (?,?,?)
     ON CONFLICT(${ownerCol[kind]}) DO UPDATE SET user_id = excluded.user_id`,
    name,
    userId,
    Date.now(),
  );
export const releaseOwnership = (kind: OwnedKind, name: string) =>
  run(`DELETE FROM ${ownerTable[kind]} WHERE ${ownerCol[kind]} = ?`, name);
export const ownerOf = (kind: OwnedKind, name: string) =>
  one<{ user_id: string }>(
    `SELECT user_id FROM ${ownerTable[kind]} WHERE ${ownerCol[kind]} = ?`,
    name,
  )?.user_id;
export const ownedNames = (kind: OwnedKind, userId: string) =>
  all<Record<string, string>>(
    `SELECT ${ownerCol[kind]} AS name FROM ${ownerTable[kind]} WHERE user_id = ?`,
    userId,
  ).map((r) => r.name);
export const allAssigned = (kind: OwnedKind) =>
  all<{ name: string; user_id: string }>(
    `SELECT ${ownerCol[kind]} AS name, user_id FROM ${ownerTable[kind]}`,
  );

/* ---------------- invites ---------------- */

export interface InviteRow {
  code: string;
  username: string;
  role: Role;
  note: string;
  max_uses: number;
  uses: number;
  expires_at: number;
  created_by: string;
  created_at: number;
}
export const createInvite = (i: {
  code: string;
  username: string;
  role: Role;
  note: string;
  maxUses: number;
  expiresAt: number;
  createdBy: string;
}) =>
  run(
    'INSERT INTO invites (code, username, role, note, max_uses, uses, expires_at, created_by, created_at) VALUES (?,?,?,?,?,0,?,?,?)',
    i.code,
    i.username,
    i.role,
    i.note,
    i.maxUses,
    i.expiresAt,
    i.createdBy,
    Date.now(),
  );
export const listInvites = () => all<InviteRow>('SELECT * FROM invites ORDER BY created_at DESC');
export const findInvite = (code: string) => one<InviteRow>('SELECT * FROM invites WHERE code = ?', code);
export const consumeInvite = (code: string) => run('UPDATE invites SET uses = uses + 1 WHERE code = ?', code);
export const deleteInvite = (code: string) => run('DELETE FROM invites WHERE code = ?', code);

/* ---------------- tickets ---------------- */

export interface TicketRow {
  id: string;
  ticket: string;
  kind: string;
  fingerprint: string;
  user_id: string | null;
  status: string;
  token: string;
  claim_hash: string;
  payload: string;
  ip: string;
  expires_at: number;
  created_at: number;
}

export const createTicket = (t: {
  id: string;
  ticket: string;
  kind?: 'login' | 'activate';
  fingerprint?: string;
  userId?: string | null;
  claimHash?: string;
  payload?: string;
  ip: string;
  expiresAt: number;
}) =>
  run(
    'INSERT INTO tickets (id, ticket, kind, fingerprint, user_id, status, claim_hash, payload, ip, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    t.id,
    t.ticket,
    t.kind ?? 'login',
    t.fingerprint ?? '',
    t.userId ?? null,
    'pending',
    t.claimHash ?? '',
    t.payload ?? '',
    t.ip,
    t.expiresAt,
    Date.now(),
  );
export const findTicket = (ticket: string) => one<TicketRow>('SELECT * FROM tickets WHERE ticket = ?', ticket);
export const completeTicket = (ticket: string, userId: string, token: string) =>
  run("UPDATE tickets SET status = 'approved', user_id = ?, token = ? WHERE ticket = ?", userId, token, ticket);
/** 激活票据：通过审核后写入证书载荷 */
export const approveActivation = (ticket: string, payload: string) =>
  run("UPDATE tickets SET status = 'approved', payload = ? WHERE ticket = ?", payload, ticket);
export const burnTicket = (ticket: string) => run('DELETE FROM tickets WHERE ticket = ?', ticket);
export const purgeTickets = () => run('DELETE FROM tickets WHERE expires_at < ?', Date.now());

/* ---------------- audit ---------------- */

export interface AuditRow {
  id: number;
  ts: number;
  user_id: string;
  username: string;
  role: string;
  ip: string;
  op: string;
  target: string;
  ok: number;
  ms: number;
  detail: string;
}

export const writeAudit = (a: {
  userId?: string;
  username?: string;
  role?: string;
  ip?: string;
  op: string;
  target?: string;
  ok: boolean;
  ms?: number;
  detail?: string;
}) =>
  run(
    'INSERT INTO audit (ts, user_id, username, role, ip, op, target, ok, ms, detail) VALUES (?,?,?,?,?,?,?,?,?,?)',
    Date.now(),
    a.userId ?? '',
    a.username ?? '',
    a.role ?? '',
    a.ip ?? '',
    a.op,
    a.target ?? '',
    a.ok ? 1 : 0,
    a.ms ?? 0,
    a.detail ?? '',
  );

export const listAudit = (opt: { limit: number; offset: number; userId?: string }) =>
  opt.userId
    ? all<AuditRow>('SELECT * FROM audit WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?', opt.userId, opt.limit, opt.offset)
    : all<AuditRow>('SELECT * FROM audit ORDER BY id DESC LIMIT ? OFFSET ?', opt.limit, opt.offset);
