#!/usr/bin/env node
/**
 * 端到端冒烟测试（本地联调用）
 *   node scripts/smoke.mjs [用户名] [证书目录]
 * 直接使用节点 https 发起双向认证请求，绕过 Windows curl 的 Schannel 限制。
 */
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SignJWT } from 'jose';

const BASE = process.env.SMOKE_BASE || 'https://127.0.0.1:8443';
const username = process.argv[2] || 'zhangsan';
const dir = process.argv[3] || '.';

const ca = fs.readFileSync(path.resolve('..', 'pki/ca/client-ca.crt'));
const cert = fs.readFileSync(path.join(dir, `${username}.crt`));
const key = fs.readFileSync(path.join(dir, `${username}.key`));

const secretFile = path.resolve('..', 'data', 'jwt.secret');
const secret = new TextEncoder().encode(fs.readFileSync(secretFile, 'utf8').trim());

const db = new DatabaseSync(path.resolve('..', 'data', 'icypanel.db'));
const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
if (!user) {
  console.error('用户不存在：' + username);
  process.exit(1);
}

function request(pathname, { method = 'GET', body, token } = {}) {
  const payload = body ? JSON.stringify(body) : null;
  return new Promise((resolve) => {
    const req = https.request(
      BASE + pathname,
      {
        method,
        ca,
        cert,
        key,
        rejectUnauthorized: false,
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = text.slice(0, 120);
          }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('error', (e) => resolve({ status: 0, json: e.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

async function mint() {
  // 从数据库读出该设备指纹，签发与之一致的令牌
  const { X509Certificate } = await import('node:crypto');
  const fpHex = new X509Certificate(cert).fingerprint256.replace(/:/g, '').toLowerCase();
  return new SignJWT({ username: user.username, role: user.role, fp: fpHex })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setIssuer('icypanel')
    .setExpirationTime('10m')
    .sign(secret);
}

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name} ${extra}`);
  }
}

const token = await mint();

console.log(`\n  冒烟测试：${username}（${user.role}）\n`);

const dev = await request('/auth/device');
check('设备证书被识别', dev.json?.authorized === true, JSON.stringify(dev.json));

const noToken = await request('/api/me');
check('缺少令牌被拒绝 401', noToken.status === 401, String(noToken.status));

const me = await request('/api/me', { token });
check('/api/me 返回身份', me.json?.ok === true && me.json?.user?.username === username);
if (me.json?.ok) {
  console.log(`      角色 ${me.json.user.roleLabel}｜菜单 ${me.json.menus.join(', ')}`);
}

const ov = await request('/api/overview', { token });
check('/api/overview 聚合成功', ov.json?.ok === true, JSON.stringify(ov.json).slice(0, 120));

const sites = await request('/api/op/site.list', { method: 'POST', token, body: { p: 1, limit: 50 } });
const siteArr = Array.isArray(sites.json?.data?.data) ? sites.json.data.data : [];
check('site.list 可调用', sites.json?.ok === true);
console.log(`      可见站点：${siteArr.map((s) => s.name).join(', ') || '(无)'}`);

const fw = await request('/api/op/security.firewall.list', { method: 'POST', token, body: {} });
if (user.role === 'admin') {
  check('管理员可读防火墙规则', fw.status === 200, String(fw.status));
} else {
  check('普通用户读防火墙被拒绝 403', fw.status === 403, `${fw.status} ${JSON.stringify(fw.json)}`);
}

const ssh = await request('/api/ssh-summary', { token });
if (user.role === 'admin') {
  check('管理员可读 SSH 摘要', ssh.json?.ok === true);
} else {
  check('普通用户读 SSH 被拒绝 403', ssh.status === 403, String(ssh.status));
}

if (user.role !== 'admin') {
  const del = await request('/api/op/site.delete', {
    method: 'POST',
    token,
    body: { id: 2, webname: 'shop.example.com' },
  });
  check('越权删除他人站点被拒绝 403', del.status === 403, `${del.status} ${JSON.stringify(del.json)}`);

  const owned = siteArr.length ? siteArr[0].name : '';
  if (owned) {
    const refuse = await request('/api/op/site.stop', { method: 'POST', token, body: { name: owned } });
    check('可操作自己名下站点', refuse.json?.ok === true, JSON.stringify(refuse.json).slice(0, 80));
  }

  const path1 = await request('/api/op/file.read', {
    method: 'POST',
    token,
    body: { path: '/etc/passwd' },
  });
  check('越权读取系统文件被拒绝 403', path1.status === 403, String(path1.status));
}

console.log(`\n  结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
