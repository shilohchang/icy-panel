import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { X509Certificate, randomUUID } from 'node:crypto';
import { config } from '../config.js';

const exec = promisify(execFile);

/**
 * 定位 openssl：优先 OPENSSL_BIN / PATH，Windows 上再回退到常见安装位置。
 * （Git for Windows 自带 openssl，但只把 usr\bin 加进 Git Bash 的 PATH，
 *  从图形界面或普通终端启动网关时会 spawn ENOENT，表现为签发证书 500。）
 */
function resolveOpenssl(): string {
  if (process.env.OPENSSL_BIN) return process.env.OPENSSL_BIN;
  if (process.platform !== 'win32') return 'openssl';

  const exe = 'openssl.exe';
  const dirs = (process.env.PATH ?? '').split(path.delimiter);
  if (dirs.some((d) => d && existsSync(path.join(d, exe)))) return 'openssl';

  const candidates = [
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
    'C:\\Program Files\\OpenSSL-Win32\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\OpenSSL-Win32\\bin\\openssl.exe',
  ];
  return candidates.find((p) => existsSync(p)) ?? 'openssl';
}

const OPENSSL = resolveOpenssl();

async function openssl(args: string[], cwd: string) {
  const { stdout, stderr } = await exec(OPENSSL, args, { cwd, maxBuffer: 8 * 1024 * 1024 });
  if (stderr && /error/i.test(stderr) && !stdout) {
    throw new Error(`openssl 执行失败：${stderr.trim()}`);
  }
  return stdout;
}

export function normalizeFingerprint(fp: string): string {
  return fp.replace(/:/g, '').toLowerCase();
}

export const caDir = path.join(config.pkiDir, 'ca');
export const clientCaCert = path.join(caDir, 'client-ca.crt');
export const clientCaKey = path.join(caDir, 'client-ca.key');
export const emergencyCaCert = path.join(caDir, 'emergency-ca.crt');
export const emergencyCaKey = path.join(caDir, 'emergency-ca.key');

export function pkiReady() {
  return existsSync(clientCaCert) && existsSync(clientCaKey);
}

async function ensureCa(name: 'client' | 'emergency') {
  const cert = name === 'client' ? clientCaCert : emergencyCaCert;
  const key = name === 'client' ? clientCaKey : emergencyCaKey;
  if (existsSync(cert) && existsSync(key)) return;
  mkdirSync(caDir, { recursive: true });
  const label = name === 'client' ? 'IcyPanel Client CA' : 'IcyPanel Emergency CA';
  const dir = mkdtempSync(path.join(tmpdir(), 'icypanel-ca-'));
  try {
    await openssl(['genrsa', '-out', 'ca.key', '4096'], dir);
    await openssl(
      [
        'req', '-x509', '-new', '-key', 'ca.key', '-days', '3650', '-sha256',
        '-subj', `/O=IcyPanel/CN=${label}`,
        '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
        '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
        '-out', 'ca.crt',
      ],
      dir,
    );
    writeFileSync(key, readFileSync(path.join(dir, 'ca.key')), { mode: 0o600 });
    writeFileSync(cert, readFileSync(path.join(dir, 'ca.crt')));
    try {
      chmodSync(key, 0o600);
    } catch {
      /* Windows 忽略 */
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface IssuedCert {
  cert: string;
  key: string;
  serial: string;
  fingerprint: string;
  subject: string;
  notAfter: number;
}

/** 签发客户端证书（服务端生成密钥对，一次性交付给用户设备） */
export async function issueClientCert(opt: {
  username: string;
  userId: string;
  label?: string;
  days?: number;
}): Promise<IssuedCert> {
  await ensureCa('client');
  const dir = mkdtempSync(path.join(tmpdir(), 'icypanel-cert-'));
  const days = String(opt.days ?? config.auth.certDays);
  try {
    const cn = `${opt.username}.${opt.userId.slice(0, 8)}`;
    await openssl(['genrsa', '-out', 'key.pem', '2048'], dir);
    await openssl(
      [
        'req', '-new', '-key', 'key.pem', '-sha256',
        '-subj', `/O=IcyPanel/CN=${cn}`,
        '-out', 'csr.pem',
      ],
      dir,
    );
    writeFileSync(
      path.join(dir, 'ext.cnf'),
      [
        'basicConstraints=critical,CA:FALSE',
        'keyUsage=critical,digitalSignature,keyEncipherment',
        'extendedKeyUsage=clientAuth',
        'subjectKeyIdentifier=hash',
        'authorityKeyIdentifier=keyid,issuer',
        `subjectAltName=DNS:${cn}`,
      ].join('\n'),
    );
    await openssl(
      [
        'x509', '-req', '-in', 'csr.pem',
        '-CA', clientCaCert, '-CAkey', clientCaKey, '-CAcreateserial',
        '-days', days, '-sha256', '-extfile', 'ext.cnf', '-out', 'cert.pem',
      ],
      dir,
    );
    const certPem = readFileSync(path.join(dir, 'cert.pem'), 'utf8');
    const keyPem = readFileSync(path.join(dir, 'key.pem'), 'utf8');
    const x509 = new X509Certificate(certPem);
    return {
      cert: certPem,
      key: keyPem,
      serial: x509.serialNumber,
      fingerprint: normalizeFingerprint(x509.fingerprint256),
      subject: x509.subject.replace(/\n/g, ', '),
      notAfter: new Date(x509.validTo).getTime(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 应急直连通道：仅签发给管理员，配合 nginx 客户端证书校验使用 */
export async function issueEmergencyCert(username: string, days = 365) {
  await ensureCa('emergency');
  const dir = mkdtempSync(path.join(tmpdir(), 'icypanel-emrg-'));
  try {
    await openssl(['genrsa', '-out', 'key.pem', '2048'], dir);
    await openssl(
      ['req', '-new', '-key', 'key.pem', '-sha256', '-subj', `/O=IcyPanel-Emergency/CN=${username}`, '-out', 'csr.pem'],
      dir,
    );
    writeFileSync(
      path.join(dir, 'ext.cnf'),
      ['basicConstraints=critical,CA:FALSE', 'extendedKeyUsage=clientAuth'].join('\n'),
    );
    await openssl(
      [
        'x509', '-req', '-in', 'csr.pem',
        '-CA', emergencyCaCert, '-CAkey', emergencyCaKey, '-CAcreateserial',
        '-days', String(days), '-sha256', '-extfile', 'ext.cnf', '-out', 'cert.pem',
      ],
      dir,
    );
    return {
      cert: readFileSync(path.join(dir, 'cert.pem'), 'utf8'),
      key: readFileSync(path.join(dir, 'key.pem'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 本地联调用自签名服务端证书（生产建议使用正式域名证书） */
export async function issueLocalServerCert(commonName = 'localhost') {
  const dir = path.join(config.pkiDir, 'server');
  mkdirSync(dir, { recursive: true });
  const tmp = mkdtempSync(path.join(tmpdir(), 'icypanel-srv-'));
  try {
    await openssl(['genrsa', '-out', 'server.key', '2048'], tmp);
    await openssl(
      [
        'req', '-x509', '-new', '-key', 'server.key', '-days', '825', '-sha256',
        '-subj', `/O=IcyPanel/CN=${commonName}`,
        '-addext', `subjectAltName=DNS:${commonName},DNS:localhost,IP:127.0.0.1`,
        '-addext', 'basicConstraints=critical,CA:FALSE',
        '-addext', 'extendedKeyUsage=serverAuth',
        '-out', 'server.crt',
      ],
      tmp,
    );
    writeFileSync(path.join(dir, 'server.key'), readFileSync(path.join(tmp, 'server.key')), { mode: 0o600 });
    writeFileSync(path.join(dir, 'server.crt'), readFileSync(path.join(tmp, 'server.crt')));
    return { cert: path.join(dir, 'server.crt'), key: path.join(dir, 'server.key') };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function inviteCode() {
  return `${randomUUID().replace(/-/g, '').slice(0, 8)}-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}
