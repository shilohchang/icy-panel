#!/usr/bin/env node
/**
 * 激活流程接口自测（不含通行密钥，模拟客户端与手机两端）
 *   node scripts/activate-test.mjs <激活码>
 */
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SMOKE_BASE || 'https://127.0.0.1:8443';
const code = process.argv[2];
const ca = fs.readFileSync(path.resolve('..', 'pki/ca/client-ca.crt'));

function post(p, body, certs, method = 'POST') {
  const payload = method === 'GET' ? '' : JSON.stringify(body || {});
  return new Promise((resolve) => {
    const req = https.request(
      BASE + p,
      {
        method,
        ca,
        rejectUnauthorized: false,
        ...(certs ? { cert: certs.cert, key: certs.key } : {}),
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('error', (e) => resolve({ status: 0, json: { error: e.message } }));
    req.write(payload);
    req.end();
  });
}

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

console.log('\n  激活流程自测\n');

// 1. 客户端：用激活码换票据
const start = await post('/activate/start', { code, label: 'test-pc' });
check('激活码可换票据', start.json?.ok === true, JSON.stringify(start.json).slice(0, 160));
const { ticket, claimSecret, qrUrl, username, hasPasskey } = start.json ?? {};
console.log(`      账号 ${username}｜已有通行密钥 ${hasPasskey}｜二维码 ${qrUrl?.slice(0, 60)}…`);

// 2. 客户端不应凭票据拿到证书（未批准）
const early = await post('/activate/poll', { ticket, claimSecret });
check('未批准时拿不到证书', early.json?.status === 'pending', JSON.stringify(early.json).slice(0, 100));

// 3. 错误的领取凭证被拒绝
const bad = await post('/activate/poll', { ticket, claimSecret: 'x'.repeat(43) });
check('错误 claimSecret 被拒绝 403', bad.status === 403, String(bad.status));

// 4. 手机端读取票据信息
const info = await post('/activate/info', { ticket });
check('手机可读取待激活账号', info.json?.ok === true && info.json?.username === username, JSON.stringify(info.json).slice(0, 120));
check('票据信息不含用户 id 等敏感字段', !('id' in (info.json ?? {})) && !('userId' in (info.json ?? {})));

// 5. 手机上开始创建通行密钥（拿到 options 即说明链路通）
const begin = await post('/activate/passkey/begin', { ticket });
check('手机端可获取注册选项', begin.json?.ok === true && !!begin.json?.options?.challenge, JSON.stringify(begin.json).slice(0, 120));

// 6. 激活码不能重复使用（同一码再换票据，能拿到，但用后会失效）
//    这里验证第二次 start 仍成功（允许重试），真正的一次性在批准时消费

// 7. 电脑路径：激活码直接换证书（不带用户名）
const enr = await post('/enroll', { code, label: 'test-pc-2' });
check('电脑路径无需用户名即可签发', enr.json?.ok === true, JSON.stringify(enr.json).slice(0, 160));
if (enr.json?.ok) {
  console.log(`      证书指纹 ${String(enr.json.fingerprint).slice(0, 16)}…｜账号 ${enr.json.username}`);
  fs.writeFileSync(path.resolve('..', 'test-device.crt'), enr.json.cert);
  fs.writeFileSync(path.resolve('..', 'test-device.key'), enr.json.key);
  const dev = await post('/auth/device', null, { cert: enr.json.cert, key: enr.json.key }, 'GET');
  check('新证书可被网关识别', dev.json?.authorized === true, JSON.stringify(dev.json).slice(0, 120));
  // 8. 该次签发消费了激活码
  const reuse = await post('/enroll', { code, label: 'x' });
  check('激活码用后失效', reuse.status >= 400, String(reuse.status));
}

// 9. 登录二维码票据：设备未绑定时不应泄露账号
const chk = await post('/auth/ticket/info', { ticket: 'nonexistent-ticket-xxxxxx' });
check('伪造登录票据被拒绝', chk.status >= 400, String(chk.status));

console.log(`\n  结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
