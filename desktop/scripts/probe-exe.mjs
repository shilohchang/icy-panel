/**
 * 用 WebView2 的远程调试端口连接运行中的 Tauri 客户端，
 * 校验 IPC 是否真的打通（页面若能拿到设备状态，说明 Rust 侧命令工作正常）。
 *   node scripts/probe-exe.mjs
 */
import puppeteer from 'puppeteer-core';

const PORT = process.env.CDP_PORT || '9222';
const OUT = 'D:/dev/icypanel/.workbuddy/shots/exe_window.png';

const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => !p.url().startsWith('devtools://')) ?? pages[0];
console.log('url:', page.url());

await new Promise((r) => setTimeout(r, 1500));

const info = await page.evaluate(() => ({
  title: document.title,
  text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 700),
  hasRoot: !!document.querySelector('.auth, .shell'),
  isTauri: '__TAURI_INTERNALS__' in window,
}));

console.log('isTauri:', info.isTauri, '| root:', info.hasRoot);
console.log('--- 页面文本 ---');
console.log(info.text);

await page.screenshot({ path: OUT });
console.log('截图:', OUT);
await browser.disconnect();
