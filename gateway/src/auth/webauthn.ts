import { randomUUID } from 'node:crypto';
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { badRequest } from '../errors.js';

export interface Flow {
  id: string;
  kind: 'register' | 'login';
  challenge: string;
  userId: string;
  username: string;
  expires: number;
}

const flows = new Map<string, Flow>();
const TTL = 5 * 60 * 1000;

function sweep() {
  const now = Date.now();
  for (const [k, v] of flows) if (v.expires < now) flows.delete(k);
}

export function putFlow(f: Omit<Flow, 'id' | 'expires'>): Flow {
  sweep();
  const flow: Flow = { ...f, id: randomUUID(), expires: Date.now() + TTL };
  flows.set(flow.id, flow);
  return flow;
}

export function takeFlow(id: string, kind: Flow['kind']): Flow {
  sweep();
  const flow = flows.get(id);
  if (!flow) throw badRequest('验证流程已过期，请重试');
  if (flow.kind !== kind) throw badRequest('验证流程类型不匹配');
  flows.delete(id);
  return flow;
}

export async function registrationOptions(user: { id: string; username: string; displayName: string }, existing: { id: string; transports: string[] }[]) {
  return generateRegistrationOptions({
    rpName: config.webauthn.rpName,
    rpID: config.webauthn.rpId,
    userID: new TextEncoder().encode(user.id),
    userName: user.username,
    userDisplayName: user.displayName,
    attestationType: 'none',
    /** 默认 60s，太短；Windows Hello 首次创建要等系统弹窗，放宽到 120s */
    timeout: 120_000,
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports as any })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });
}

export async function verifyRegistration(flow: Flow, response: any, origins?: string[]) {
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: flow.challenge,
    // 页面可能来自一次性随机端口，允许的 origin 由调用方一并传入
    expectedOrigin: origins?.length ? origins : config.webauthn.origin,
    expectedRPID: config.webauthn.rpId,
    requireUserVerification: false,
  });
  if (!result.verified || !result.registrationInfo) throw badRequest('通行密钥注册验证失败');
  const cred = result.registrationInfo.credential;
  return {
    credId: cred.id,
    publicKey: Buffer.from(cred.publicKey).toString('base64url'),
    counter: cred.counter ?? 0,
    transports: JSON.stringify(cred.transports ?? []),
  };
}

export async function authenticationOptions(creds: { id: string; transports: string[] }[]) {
  return generateAuthenticationOptions({
    rpID: config.webauthn.rpId,
    /** 同上：放宽到 120s，避免用户在系统弹窗里多等一下就被判超时 */
    timeout: 120_000,
    allowCredentials: creds.map((c) => ({ id: c.id, transports: c.transports as any })),
    userVerification: 'preferred',
  });
}

export async function verifyAuthentication(
  flow: Flow,
  response: any,
  cred: { id: string; publicKey: string; counter: number; transports: string },
  origins?: string[],
) {
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: flow.challenge,
    /**
     * WebAuthn 的 origin 是「协议+域名+端口」，一次性随机端口会让浏览器上报
     * https://域名:3xxxx，因此这里必须同时接受主 origin 与本次的临时 origin。
     */
    expectedOrigin: origins?.length ? origins : config.webauthn.origin,
    expectedRPID: config.webauthn.rpId,
    requireUserVerification: false,
    credential: {
      id: cred.id,
      publicKey: Buffer.from(cred.publicKey, 'base64url'),
      counter: cred.counter,
      transports: JSON.parse(cred.transports || '[]'),
    },
  });
  if (!result.verified) throw badRequest('通行密钥校验失败');
  return { newCounter: result.authenticationInfo.newCounter };
}
