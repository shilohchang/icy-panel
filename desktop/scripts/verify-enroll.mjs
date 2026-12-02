/**
 * 通过 WebView2 调试端口直接调用客户端的 Rust 命令，
 * 验证「设备证书签发」这条真实链路（不触发浏览器跳转）。
 *   node scripts/verify-enroll.mjs <邀请码> <用户名>
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const invite = process.argv[2];
const username = process.argv[3] || 'demo';
const PORT = process.env.CDP_PORT || '9222';
const OUT = 'D:/dev/icypanel/.workbuddy/shots/exe_enrolled.png';

const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => !p.url().startsWith('devtools://')) ?? pages[0];

const result = await page.evaluate(async (invite, username) => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  try {
    const enroll = await invoke('enroll', { invite, username, label: '编译验证机' });
    const status = await invoke('device_status');
    return { enroll, status };
  } catch (e) {
    return { error: String(e) };
  }
}, invite, username);

console.log('enroll:', JSON.stringify(result.enroll ?? result.error, null, 2).slice(0, 600));
console.log('device_status:', JSON.stringify(result.status, null, 2).slice(0, 600));

// 检查证书是否真的落盘
const dir = path.join(process.env.APPDATA || '', 'cn.icypanel.desktop');
for (const f of ['device.crt', 'device.key', 'config.json']) {
  const p = path.join(dir, f);
  const exists = fs.existsSync(p);
  console.log(`${exists ? '✓' : '✗'} ${f}`, exists ? `${fs.statSync(p).size} bytes` : '');
}

await page.reload({ waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 1500));
const text = await page.evaluate(() => (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 400));
console.log('--- 刷新后页面 ---');
console.log(text);
await page.screenshot({ path: OUT });
console.log('截图:', OUT);
await browser.disconnect();
