#!/usr/bin/env node
/**
 * 宝塔面板模拟器（仅用于本地联调，不参与生产部署）
 *   node scripts/mock-panel.mjs [port]
 * 会校验 request_time / request_token 签名，可用于验证网关签名逻辑。
 */
import http from 'node:http';
import { createHash } from 'node:crypto';

const PORT = Number(process.argv[2] || 8888);
const API_SK = process.env.MOCK_API_SK || 'test-api-key';
const md5 = (s) => createHash('md5').update(s).digest('hex');

let sites = [
  { id: 1, name: 'blog.example.com', path: '/www/wwwroot/blog.example.com', status: '1', ps: '博客', domain: 'blog.example.com', php: '82' },
  { id: 2, name: 'shop.example.com', path: '/www/wwwroot/shop.example.com', status: '1', ps: '商城', domain: 'shop.example.com', php: '82' },
  { id: 3, name: 'api.example.com', path: '/www/wwwroot/api.example.com', status: '1', ps: '接口服务', domain: 'api.example.com', php: '82' },
];
const dbs = [
  { id: 1, name: 'blog_db', username: 'blog_db', type: 'MySQL', ps: '博客库' },
  { id: 2, name: 'shop_db', username: 'shop_db', type: 'MySQL', ps: '商城库' },
];
const crons = [
  { id: 1, name: '每日备份', type: 'day', where1: '3', sType: 'toBackup', sBody: 'site', status: '1' },
];

function ok(data) {
  return JSON.stringify(typeof data === 'object' ? { status: true, ...data } : { status: true, msg: data });
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const action = body.get('action') || '';
    const rt = body.get('request_time') || '';
    const token = body.get('request_token') || '';

    if (process.env.MOCK_SKIP_AUTH !== '1') {
      const expected = md5(rt + md5(API_SK));
      if (!rt || token !== expected) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: false, msg: '签名校验失败' }));
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'panel_session=mock; Path=/' });
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/system') {
      if (action === 'GetSystemTotal')
        return res.end(ok({
          system: 'Ubuntu 22.04.4 LTS',
          version: '9.2.0',
          time: '12 天 3 小时',
          cpuNum: 8,
          cpuRealUsed: 12.5,
          memTotal: 16384,
          memRealUsed: 6240,
          memFree: 4000,
          loadAverage: [0.42, 0.55, 0.61],
        }));
      if (action === 'GetDiskInfo')
        return res.end(ok({ size: [100, 42.6, 57.4, 42.6], inodes: [2621440, 82410, 2539030, 3.1] }));
      if (action === 'GetNetWork')
        return res.end(ok({ up: 1.24, down: 3.87, upTotal: 1024.5, downTotal: 8456.2 }));
    }

    if (p === '/data' && action === 'getData') {
      const table = body.get('table');
      if (table === 'sites') return res.end(ok({ data: sites, page: `共 ${sites.length} 条` }));
      if (table === 'databases') return res.end(ok({ data: dbs, page: `共 ${dbs.length} 条` }));
      return res.end(ok({ data: [] }));
    }

    if (p === '/site') {
      if (action === 'AddSite') {
        const name = body.get('webname');
        if (sites.some((s) => s.name === name)) return res.end(JSON.stringify({ status: false, msg: '站点已存在' }));
        sites.push({
          id: sites.length + 1,
          name,
          path: body.get('path') || `/www/wwwroot/${name}`,
          status: '1',
          ps: body.get('ps') || '',
          domain: name,
          php: '82',
        });
        return res.end(ok({ siteId: sites.length }));
      }
      if (action === 'DeleteSite') {
        sites = sites.filter((s) => s.name !== body.get('webname'));
        return res.end(ok('删除成功'));
      }
      if (action === 'SiteStart' || action === 'SiteStop') {
        const name = body.get('name');
        const s = sites.find((x) => x.name === name);
        if (!s) return res.end(JSON.stringify({ status: false, msg: '站点不存在' }));
        s.status = action === 'SiteStart' ? '1' : '0';
        return res.end(ok('操作成功'));
      }
    }

    if (p === '/database') {
      if (action === 'AddDatabase') {
        const name = body.get('name');
        if (dbs.some((d) => d.name === name)) return res.end(JSON.stringify({ status: false, msg: '数据库已存在' }));
        dbs.push({ id: dbs.length + 1, name, username: body.get('db_user'), type: body.get('type') || 'MySQL', ps: body.get('ps') || '' });
        return res.end(ok('创建成功'));
      }
      if (action === 'DeleteDatabase') {
        const name = body.get('name');
        for (let i = dbs.length - 1; i >= 0; i--) if (dbs[i].name === name) dbs.splice(i, 1);
        return res.end(ok('删除成功'));
      }
    }

    if (p === '/files') {
      if (action === 'GetDir') {
        const base = body.get('path') || '/';
        return res.end(ok({
          path: base,
          dirs: base === '/www/wwwlogs'
            ? []
            : [{ name: 'www', path: '/www', mtime: 1700000000 }],
          files: base === '/www/wwwlogs'
            ? [
                { name: 'blog.example.com.log', path: '/www/wwwlogs/blog.example.com.log', size: 20480, mtime: 1700000000 },
                { name: 'shop.example.com.log', path: '/www/wwwlogs/shop.example.com.log', size: 8192, mtime: 1700000000 },
                { name: 'api.example.com.log', path: '/www/wwwlogs/api.example.com.log', size: 4096, mtime: 1700000000 },
              ]
            : [
                { name: 'index.php', path: `${base}/index.php`, size: 1024, mtime: 1700000000 },
                { name: '.env', path: `${base}/.env`, size: 256, mtime: 1700000000 },
              ],
        }));
      }
      if (action === 'GetFileBody') {
        const file = body.get('path') || '';
        if (file === '/etc/ssh/sshd_config') {
          return res.end(ok({
            data: '# mock sshd_config\nPort 22022\nPermitRootLogin no\nPasswordAuthentication no\nPubkeyAuthentication yes\n',
          }));
        }
        return res.end(ok({ data: `<?php\n// ${file}\necho "hello";\n` }));
      }
      if (action === 'SaveFile') return res.end(ok('保存成功'));
    }

    if (p === '/crontab') {
      if (action === 'GetCrontab') return res.end(ok({ data: crons }));
      if (action === 'AddCrontab') return res.end(ok('添加成功'));
      if (action === 'DelCrontab') {
        const id = Number(body.get('id'));
        for (let i = crons.length - 1; i >= 0; i--) if (crons[i].id === id) crons.splice(i, 1);
        return res.end(ok('删除成功'));
      }
    }

    if (p === '/firewall') {
      if (action === 'GetList')
        return res.end(ok({
          data: [
            { id: 1, port: '22', ps: 'SSH', types: 'accept', address: 'all' },
            { id: 2, port: '80,443', ps: 'Web', types: 'accept', address: 'all' },
            { id: 3, port: '8888', ps: '面板', types: 'accept', address: '10.0.0.0/8' },
          ],
        }));
    }

    res.end(JSON.stringify({ status: false, msg: `mock 未实现：${p}?action=${action}` }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`  宝塔面板模拟器已启动 http://127.0.0.1:${PORT}  API_SK=${API_SK}`);
});
