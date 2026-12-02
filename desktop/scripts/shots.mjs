import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.SHOT_URL || 'http://localhost:4173/';
const OUT = process.env.SHOT_DIR || 'D:/dev/icypanel/.workbuddy/shots';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  args: ['--no-sandbox', '--force-device-scale-factor=1', '--hide-scrollbars'],
});

const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('icypanel.demoSession', '1');
  if (!localStorage.getItem('icypanel.demoRole')) localStorage.setItem('icypanel.demoRole', 'admin');
});
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text());
});

await page.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 900));

const shots = process.argv.slice(2);
const plan = shots.length ? shots : ['dashboard', 'sites', 'databases', 'files', 'cron', 'logs', 'users', 'audit', 'advanced', 'settings'];

for (const name of plan) {
  const label = {
    dashboard: '概览', sites: '网站', databases: '数据库', files: '文件',
    cron: '计划任务', logs: '日志', users: '用户与设备', audit: '审计日志',
    advanced: '安全与系统', settings: '设置',
  }[name];
  const clicked = await page.evaluate((text) => {
    const nodes = Array.from(document.querySelectorAll('button, .nav-item'));
    const target = nodes.find((n) => n.textContent?.trim() === text);
    if (target) { target.click(); return true; }
    return false;
  }, label);
  if (!clicked) {
    console.log('skip (not found):', name);
    continue;
  }
  await new Promise((r) => setTimeout(r, 700));
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('shot:', name);
}

// 登录页：清掉会话后重新加载
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle2' });
const page2 = await browser.newPage();
await page2.setViewport({ width: 1440, height: 900 });
await page2.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 500));
await page2.screenshot({ path: `${OUT}/login.png` });
console.log('shot: login');

if (errors.length) {
  console.log('\n页面异常：');
  for (const e of errors.slice(0, 12)) console.log(' -', e);
}

await browser.close();
