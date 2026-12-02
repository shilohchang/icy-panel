#!/usr/bin/env node
/**
 * IcyPanel 管理命令行
 *   npm run cli -- init [hostname]       初始化 PKI 与本地联调证书
 *   npm run cli -- user:add <用户名> <角色> [显示名]
 *   npm run cli -- user:list
 *   npm run cli -- invite <用户名>
 *   npm run cli -- cert:issue <用户名>
 *   npm run cli -- cert:emergency <用户名>
 *   npm run cli -- bt:test
 *   npm run cli -- probe                 探测面板接口可用性
 */
import { randomUUID, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.js';
import { migrate } from './db.js';
import { bt } from './bt/client.js';
import { OPS } from './bt/ops.js';
import {
  assignOwnership,
  createInvite,
  createUser,
  findUserByName,
  listUsers,
  releaseOwnership,
} from './store.js';
import {
  issueClientCert,
  issueEmergencyCert,
  issueLocalServerCert,
  inviteCode,
  pkiReady,
} from './pki/index.js';
import type { Role } from './permissions.js';

const [, , cmd, ...rest] = process.argv;

function die(msg: string): never {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

const ROLES: Role[] = ['admin', 'ops', 'user'];

async function main() {
  switch (cmd) {
    case 'init': {
      const hostname = rest[0] || 'localhost';
      const server = await issueLocalServerCert(hostname);
      await issueClientCert({ username: 'probe', userId: randomUUID(), days: 1 }).catch(() => null);
      console.log(`
  ✓ 根 CA 已生成
      ${config.pkiDir}/ca/client-ca.crt     客户端证书根 CA（网关用它校验设备）
      ${config.pkiDir}/ca/emergency-ca.crt  应急直连通道根 CA
  ✓ 本地联调服务端证书
      ${server.cert}
      ${server.key}

  下一步：
    1) 复制 gateway/.env.example 为 gateway/.env，填入 BT_API_SK 等
    2) 生产环境请把 ICYPANEL_TLS_CERT/KEY 换成正式域名证书（浏览器需要信任）
    3) npm run cli -- user:add admin admin
    4) npm run dev
`);
      return;
    }

    case 'user:add': {
      migrate();
      const username = rest[0];
      const role = (rest[1] || 'user') as Role;
      const displayName = rest[2] || username;
      if (!username) die('用法：user:add <用户名> <admin|ops|user> [显示名]');
      if (!ROLES.includes(role)) die(`角色必须是 ${ROLES.join(' / ')}`);
      const existing = findUserByName(username);
      if (existing) die(`用户 ${username} 已存在`);
      const id = randomUUID();
      createUser({ id, username, displayName, role });
      const code = inviteCode();
      createInvite({
        code,
        username,
        role,
        note: '首次设备激活',
        maxUses: 1,
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdBy: 'cli',
      });
      console.log(`
  ✓ 已创建用户 ${username}（${role}）
  ✓ 一次性激活码（7 天有效）

      ${code}

  把激活码交给用户：客户端输入后即可扫码激活或用 Windows Hello 激活。
`);
      return;
    }

    case 'user:list': {
      migrate();
      const rows = listUsers();
      console.log('\n  用户名            角色     状态      创建时间');
      console.log('  ' + '-'.repeat(58));
      for (const u of rows) {
        console.log(
          `  ${u.username.padEnd(16)}  ${u.role.padEnd(7)} ${u.status.padEnd(9)} ${new Date(u.created_at).toLocaleString('zh-CN')}`,
        );
      }
      console.log('');
      return;
    }

    case 'invite': {
      migrate();
      const username = rest[0];
      if (!username) die('用法：invite <用户名>');
      const user = findUserByName(username);
      if (!user) die(`用户 ${username} 不存在`);
      const code = inviteCode();
      createInvite({
        code,
        username,
        role: user.role,
        note: '设备激活',
        maxUses: 1,
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdBy: 'cli',
      });
      console.log(`\n  ✓ 新激活码：${code}\n`);
      return;
    }

    case 'cert:issue': {
      migrate();
      const username = rest[0];
      if (!username) die('用法：cert:issue <用户名>');
      const user = findUserByName(username);
      if (!user) die(`用户 ${username} 不存在`);
      const issued = await issueClientCert({ username: user.username, userId: user.id });
      const dir = path.join(config.pkiDir, "issued");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${username}.crt`), issued.cert);
      writeFileSync(path.join(dir, `${username}.key`), issued.key, { mode: 0o600 });
      console.log(`
  ✓ 证书已签发（未登记到设备表，请在管理端"设备"中添加指纹）
      证书  ${path.join(dir, `${username}.crt`)}
      私钥  ${path.join(dir, `${username}.key`)}
      指纹  ${issued.fingerprint}
      到期  ${new Date(issued.notAfter).toLocaleString('zh-CN')}
`);
      return;
    }

    case 'cert:emergency': {
      const username = rest[0];
      if (!username) die('用法：cert:emergency <用户名>');
      migrate();
      const user = findUserByName(username);
      if (!user) die(`用户 ${username} 不存在`);
      if (user.role !== 'admin') die('应急直连证书只允许签发给 admin 角色');
      const issued = await issueEmergencyCert(username);
      const dir = path.join(config.pkiDir, "issued");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `emergency-${username}.crt`), issued.cert);
      writeFileSync(path.join(dir, `emergency-${username}.key`), issued.key, { mode: 0o600 });
      console.log(`
  ✓ 应急直连证书已签发
      ${path.join(dir, `emergency-${username}.crt`)}
      ${path.join(dir, `emergency-${username}.key`)}

  导入浏览器后访问 https://<服务器>:8899（见 deploy/emergency-nginx.conf）
`);
      return;
    }

    case 'assign': {
      migrate();
      const kind = rest[0];
      const name = rest[1];
      const username = rest[2];
      if (!kind || !name) die('用法：assign <site|database> <名称> <用户名|none>');
      if (kind !== 'site' && kind !== 'database') die('类型必须是 site 或 database');
      if (!username || username === 'none') {
        releaseOwnership(kind, name);
        console.log(`\n  ✓ 已解除 ${kind} ${name} 的归属\n`);
        return;
      }
      const user = findUserByName(username);
      if (!user) die(`用户 ${username} 不存在`);
      assignOwnership(kind, name, user.id);
      console.log(`\n  ✓ ${kind} ${name} 已归属 ${username}\n`);
      return;
    }

    case 'seed': {
      migrate();
      const defs: { username: string; role: Role; name: string }[] = [
        { username: 'admin', role: 'admin', name: '系统管理员' },
        { username: 'ops1', role: 'ops', name: '运维小李' },
        { username: 'demo1', role: 'user', name: '张三' },
      ];
      console.log('\n  测试账号（已存在的用户只补发激活码）\n');
      console.log('  用户名      角色     激活码');
      console.log('  ' + '-'.repeat(48));
      for (const d of defs) {
        let user = findUserByName(d.username);
        if (!user) {
          createUser({ id: randomUUID(), username: d.username, displayName: d.name, role: d.role });
          user = findUserByName(d.username);
        }
        if (!user) {
          console.log(`  ${d.username.padEnd(10)}  创建失败`);
          continue;
        }
        const code = inviteCode();
        createInvite({
          code,
          username: d.username,
          role: d.role,
          note: '本地联调',
          maxUses: 1,
          expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
          createdBy: 'cli',
        });
        console.log(`  ${d.username.padEnd(10)}  ${d.role.padEnd(6)}  ${code}`);
      }
      // 本地模拟面板里有两个站点，顺手划给 demo1，便于验证"只看自己站点"
      const demo = findUserByName('demo1');
      if (demo) {
        for (const name of ['blog.example.com', 'docs.example.com']) {
          assignOwnership('site', name, demo.id);
        }
        console.log('  · blog.example.com / docs.example.com 已归属 demo1（模拟面板数据）\n');
      }

      console.log(`
  用法：客户端粘贴激活码 → 手机扫码激活 / 在电脑上激活
  补发激活码：npm run cli -- invite <用户名>
  重置数据：  删除 data/icypanel.db（pki/ 保留即可）
`);
      return;
    }

    case 'bt:test': {
      const res = await bt.call('/system', { action: 'GetSystemTotal' });
      console.log('\n  ✓ 面板连通，返回：');
      console.log(JSON.stringify(res.raw, null, 2).split('\n').slice(0, 24).join('\n'));
      return;
    }

    case 'doctor': {
      const line = (ok: boolean, label: string, detail = '') =>
        console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? '  ' + detail : ''}`);

      console.log('\n  IcyPanel 环境自检\n');

      /* ---- 证书与密钥 ---- */
      line(existsSync(config.tls.cert), '服务端证书', config.tls.cert);
      line(existsSync(config.tls.key), '服务端私钥', config.tls.key);
      line(existsSync(config.tls.ca), '客户端根 CA', config.tls.ca);
      line(Boolean(config.bt.apiSk), '宝塔接口密钥', config.bt.apiSk ? '已配置' : '未配置 BT_API_SK');

      if (existsSync(config.tls.cert)) {
        try {
          const x = new X509Certificate(readFileSync(config.tls.cert));
          const days = Math.floor((new Date(x.validTo).getTime() - Date.now()) / 86400000);
          const names = (x.subjectAltName ?? '').replace(/DNS:/g, '').replace(/,/g, ', ');
          line(days > 0, '证书有效期', `${days} 天后到期${names ? ' · ' + names.slice(0, 80) : ''}`);
        } catch {
          line(false, '证书解析', '无法解析，可能不是 PEM 格式');
        }
      }

      /* ---- 手机扫码可达性 ---- */
      const origin = config.webauthn.origin;
      const rpId = config.webauthn.rpId;
      let host = '';
      try {
        host = new URL(origin).hostname;
      } catch {
        console.log(`  ✗ ICYPANEL_ORIGIN 格式错误：${origin}`);
      }
      const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(host);
      const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(rpId) || rpId.includes(':');

      console.log('');
      console.log('  通行密钥与手机扫码\n');
      line(!isIp, 'rpId 合法性', isIp ? `${rpId} 是 IP，WebAuthn 不接受 IP 作为 rpId` : rpId);
      line(!isLoopback, '扫码可达性', isLoopback ? `${host} 只有本机可访问，手机打不开` : `${origin}`);

      if (isLoopback || isIp) {
        const ips = Object.values(os.networkInterfaces())
          .flat()
          .filter((i): i is os.NetworkInterfaceInfo => Boolean(i) && i!.family === 'IPv4' && !i!.internal)
          .map((i) => i.address);
        console.log(`
  手机上打不开 ${origin} 是正常的：localhost 指向手机自己。
  而且 WebAuthn 要求「可信任的 https 域名」，IP 地址不能作为 rpId，所以不能直接换成 192.168.x.x。

  三种做法：

  A. 内网穿透（本地测手机最省事）
     cloudflared tunnel --url https://localhost:8443 --no-tls-verify
     把输出的 https 域名填进 gateway/.env：
       ICYPANEL_ORIGIN=https://<你的域名>
       ICYPANEL_RP_ID=<你的域名>
     重启网关，二维码就会指向公网域名。

  B. 局域网域名（适合长期内网使用）
     给本机配一个手机能解析的域名（路由器 DNS / 自建 DNS），
     用该域名签一张证书并把 CA 装进手机，rpId 与域名保持一致。

  C. 不折腾手机：客户端选「在电脑上激活」，用 Windows Hello 完成。

  本机网卡地址：${ips.length ? ips.join(', ') : '未检测到'}
`);
      }

      /* ---- 面板连通性 ---- */
      console.log('  宝塔面板\n');
      const btHost = (() => {
        try {
          return new URL(config.bt.baseUrl).hostname;
        } catch {
          return '';
        }
      })();
      line(['127.0.0.1', 'localhost', '::1'].includes(btHost), '面板地址', config.bt.baseUrl);
      if (!['127.0.0.1', 'localhost', '::1'].includes(btHost)) {
        console.log('      网关与面板不同机：需把网关出口 IP 加入面板「授权 IP」');
      }
      try {
        const res = await bt.call('/system', { action: 'GetSystemTotal' });
        const ok = !(res.raw && res.raw.status === false);
        line(ok, '面板连通', ok ? `${config.bt.baseUrl} · ${res.raw?.version ?? ''}` : String(res.raw?.msg ?? ''));
      } catch (err) {
        line(false, '面板连通', (err as Error).message);
      }

      const users = (() => {
        try {
          migrate();
          return listUsers();
        } catch {
          return [];
        }
      })();
      console.log(`\n  账号：${users.length} 个${users.length ? '（' + users.map((u) => u.username).join(', ') + '）' : '，可执行 npm run seed'}\n`);
      return;
    }

    case 'probe': {
      if (!pkiReady()) console.warn('  ! PKI 尚未初始化，可先执行 init');
      console.log('\n  探测面板接口（以当前面板版本为准，失败项请调整 src/bt/ops.ts）\n');
      const probes = OPS.filter((o) => o.group !== 'file' && o.group !== 'log');
      for (const op of probes) {
        const params: Record<string, string | number> = {};
        if (op.fixed) for (const [k, v] of Object.entries(op.fixed)) if (v != null) params[k] = v as any;
        if (op.schema && 'p' in op.schema) params.p = 1;
        if (op.schema && 'limit' in op.schema) params.limit = 10;
        try {
          const res = await bt.call(op.path, { action: op.action, ...params });
          const ok = !(res.raw && res.raw.status === false);
          const brief = ok ? 'OK' : `FAIL ${String(res.raw?.msg ?? '').slice(0, 60)}`;
          console.log(`  ${ok ? '✓' : '✗'} ${op.key.padEnd(26)} ${op.path}?action=${op.action}  ${brief}`);
        } catch (err) {
          console.log(`  ✗ ${op.key.padEnd(26)} ${(err as Error).message}`);
        }
      }
      console.log('');
      return;
    }

    default:
      console.log(`
  IcyPanel 管理命令行

    init [hostname]              初始化 CA 与本地联调服务端证书
    user:add <用户名> <角色>      新建用户并生成一次性激活码
    user:list                    列出用户
    invite <用户名>              生成新的激活码
    cert:issue <用户名>          直接签发网关设备证书
    cert:emergency <用户名>      签发应急直连证书（仅 admin）
    assign <site|db> <名称> <用户名>  分配资源归属（none 表示解除）
    doctor                       环境自检：证书、rpId、手机扫码可达性、面板连通性
    seed                         本地联调：一键建 admin/ops1/demo1 并输出激活码
    bt:test                      测试宝塔面板连通性
    probe                        逐个探测面板接口可用性

  角色：admin（超级管理员）/ ops（运维）/ user（站点用户）
`);
  }
}

main().catch((err) => die((err as Error).message));
