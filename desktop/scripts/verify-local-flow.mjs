/**
 * 用真实的 exe 走一遍本地激活流程：粘贴激活码 → 手机扫码激活 → 应弹出二维码。
 *   node scripts/verify-local-flow.mjs <激活码>
 */
import puppeteer from 'puppeteer-core';

const code = process.argv[2];
const OUT = 'D:/dev/icypanel/.workbuddy/shots';

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => !p.url().startsWith('devtools://')) ?? pages[0];
await new Promise((r) => setTimeout(r, 1200));

console.log('window:', await page.evaluate(() => `${innerWidth}x${innerHeight}`));

// 进入激活页
await page.evaluate(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === '激活新账号');
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 500));

const input = await page.$('input.input');
await input.click();
await page.keyboard.type(code, { delay: 8 });
await new Promise((r) => setTimeout(r, 300));

await page.evaluate(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').includes('手机扫码激活'));
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 2000));

const state = await page.evaluate(() => ({
  modal: !!document.querySelector('.modal-open'),
  qr: !!document.querySelector('.qr-box img'),
  text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 160).replace(/\n/g, ' | '),
}));
console.log('modal:', state.modal, '| qr:', state.qr);
console.log('text:', state.text);

await page.screenshot({ path: `${OUT}/exe_local_activate.png` });
await browser.disconnect();
