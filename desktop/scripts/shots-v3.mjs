import puppeteer from 'puppeteer-core';

const OUT = 'D:/dev/icypanel/.workbuddy/shots';
const URL = 'http://localhost:4173/';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  defaultViewport: { width: 440, height: 640, deviceScaleFactor: 2 },
  args: ['--hide-scrollbars'],
});

// 已登录过（头像态），竖版窗口
let page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('icypanel.demoBound', '1');
  localStorage.removeItem('icypanel.demoSession');
  localStorage.setItem('icypanel.lastUser', JSON.stringify({ username: 'zhangsan', displayName: '张三' }));
});
await page.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 900));
await page.screenshot({ path: `${OUT}/v3_login_known.png` });
console.log('shot v3_login_known');
await page.close();

// 未登录过
page = await browser.newPage();
await page.evaluateOnNewDocument(() => localStorage.clear());
await page.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 900));
await page.screenshot({ path: `${OUT}/v3_login_fresh.png` });
console.log('shot v3_login_fresh');
await page.close();

// 归属页（宽窗）
const wide = await browser.newPage();
await wide.setViewport({ width: 1280, height: 800 });
await wide.evaluateOnNewDocument(() => {
  localStorage.setItem('icypanel.demoBound', '1');
  localStorage.setItem('icypanel.demoSession', '1');
  localStorage.setItem('icypanel.demoRole', 'admin');
});
await wide.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 800));
await wide.evaluate(() => {
  const b = Array.from(document.querySelectorAll('.menu button, button')).find((x) => (x.textContent || '').trim() === '用户与设备');
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 700));
await wide.evaluate(() => {
  const b = Array.from(document.querySelectorAll('.tab')).find((x) => (x.textContent || '').trim() === '归属');
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 900));
await wide.screenshot({ path: `${OUT}/v3_ownership.png` });
const txt = await wide.evaluate(() => (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 300));
console.log('ownership:', txt.replace(/\n/g, ' | ').slice(0, 260));

await browser.close();
console.log('done');
