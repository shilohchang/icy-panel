import puppeteer from 'puppeteer-core';

const OUT = 'D:/dev/icypanel/.workbuddy/shots';
const URL = 'http://localhost:4173/';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  defaultViewport: { width: 1280, height: 800 },
  args: ['--hide-scrollbars'],
});

async function shot(name, pre, after) {
  const page = await browser.newPage();
  if (pre) await page.evaluateOnNewDocument(pre);
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 900));
  if (after) await after(page);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const text = await page.evaluate(() => (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 220));
  console.log(`\n== ${name} ==\n${text.replace(/\n/g, ' | ')}`);
  await page.close();
}

// 1) 从未登录过
await shot('v2_login_fresh', () => {
  localStorage.clear();
});

// 2) 登录过：头像 + 用户名
await shot('v2_login_known', () => {
  localStorage.setItem('icypanel.demoBound', '1');
  localStorage.setItem('icypanel.demoSession', '');
  localStorage.setItem('icypanel.lastUser', JSON.stringify({ username: 'zhangsan', displayName: '张三' }));
});

// 3) 激活页
await shot('v2_activate', () => {
  localStorage.clear();
}, async (page) => {
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').includes('激活新账号'));
    if (b) b.click();
  });
  await new Promise((r) => setTimeout(r, 500));
});

// 4) 控制台各页
const pages = [
  ['v2_dashboard', '概览'],
  ['v2_sites', '网站'],
  ['v2_databases', '数据库'],
  ['v2_users', '用户与设备'],
  ['v2_audit', '审计日志'],
  ['v2_advanced', '安全与系统'],
  ['v2_settings', '设置'],
];

for (const [name, label] of pages) {
  await shot(name, () => {
    localStorage.setItem('icypanel.demoBound', '1');
    localStorage.setItem('icypanel.demoSession', '1');
    localStorage.setItem('icypanel.demoRole', 'admin');
    localStorage.setItem('icypanel.lastUser', JSON.stringify({ username: 'admin', displayName: '超级管理员' }));
  }, async (page) => {
    await page.evaluate((label) => {
      const b = Array.from(document.querySelectorAll('.menu button, button')).find((x) => (x.textContent || '').trim() === label);
      if (b) b.click();
    }, label);
    await new Promise((r) => setTimeout(r, 600));
  });
}

await browser.close();
console.log('\ndone');
