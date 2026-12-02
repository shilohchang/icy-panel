import { SignJWT, jwtVerify } from 'jose';
import type { FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { unauthorized, forbidden } from '../errors.js';
import { findUserById, type UserRow } from '../store.js';
import type { SessionUser } from '../bt/ops.js';
import { normalizeFingerprint } from '../pki/index.js';

const secret = new TextEncoder().encode(config.auth.jwtSecret);

export interface TokenClaims {
  sub: string;
  username: string;
  role: string;
  /** 绑定的设备证书指纹，空串表示仅用于完成桌面登录票据 */
  fp: string;
}

export function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    role: row.role,
    extraPerms: row.extra_perms ? row.extra_perms.split(',').filter(Boolean) : [],
  };
}

export async function signSession(user: SessionUser, fingerprint: string): Promise<string> {
  return new SignJWT({ username: user.username, role: user.role, fp: fingerprint })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuedAt()
    .setIssuer('icypanel')
    .setExpirationTime(`${config.auth.sessionMinutes}m`)
    .sign(secret);
}

export async function verifySession(token: string): Promise<TokenClaims> {
  const { payload } = await jwtVerify(token, secret, { issuer: 'icypanel' });
  return {
    sub: String(payload.sub),
    username: String(payload.username ?? ''),
    role: String(payload.role ?? ''),
    fp: String(payload.fp ?? ''),
  };
}

/**
 * 设备注册票据：客户端刚拿到设备证书后，用它换取一次通行密钥注册机会。
 * 与设备证书指纹绑定，10 分钟有效，一次性消费。
 */
export async function signEnrollToken(userId: string, username: string, fingerprint: string) {
  return new SignJWT({ username, fp: fingerprint, typ: 'enroll' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuedAt()
    .setIssuer('icypanel')
    .setExpirationTime('10m')
    .sign(secret);
}

export async function verifyEnrollToken(token: string) {
  const { payload } = await jwtVerify(token, secret, { issuer: 'icypanel' });
  if (payload.typ !== 'enroll') throw unauthorized('票据类型不正确');
  return { userId: String(payload.sub), username: String(payload.username ?? ''), fp: String(payload.fp ?? '') };
}

/** 读取当前 TLS 握手得到的客户端证书指纹（小写、无冒号） */
export function peerFingerprint(req: FastifyRequest): string | null {
  const socket = req.raw.socket as any;
  if (!socket || typeof socket.getPeerCertificate !== 'function') return null;
  if (!socket.authorized) return null;
  const cert = socket.getPeerCertificate();
  if (!cert || !cert.fingerprint256) return null;
  return normalizeFingerprint(cert.fingerprint256);
}

export interface AuthContext {
  user: SessionUser;
  fingerprint: string;
  ip: string;
}

/**
 * 校验会话。默认要求令牌与当前设备证书指纹一致，
 * 只有 allowUnbound 时才接受未绑定设备的令牌（用于完成桌面登录票据）。
 */
export async function requireUser(req: FastifyRequest, allowUnbound = false): Promise<AuthContext> {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw unauthorized('缺少访问令牌');

  let claims: TokenClaims;
  try {
    claims = await verifySession(token);
  } catch {
    throw unauthorized('会话已失效，请重新登录');
  }

  const fp = peerFingerprint(req);
  if (!fp) throw forbidden('需要有效的设备证书');

  if (claims.fp === '') {
    if (!allowUnbound) throw forbidden('该令牌仅用于完成设备授权');
  } else if (claims.fp !== fp) {
    throw forbidden('令牌与当前设备证书不匹配');
  }

  const row = findUserById(claims.sub);
  if (!row) throw unauthorized('用户不存在');
  if (row.status !== 'active') throw forbidden('账号已停用');

  return { user: toSessionUser(row), fingerprint: fp, ip: clientIp(req) };
}

/** 网关直接对外监听，不信任 X-Forwarded-For，避免伪造来源 IP 绕过审计 */
export function clientIp(req: FastifyRequest): string {
  return req.socket.remoteAddress ?? req.ip;
}
