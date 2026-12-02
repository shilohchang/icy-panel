import puppeteer from 'puppeteer-core';

const URL = process.env.SHOT_URL || 'http://localhost:4173/';
const OUT = 'D:/dev/icypanel/.workbuddy/shots';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  defaultViewport: { width: 1360, height: 840 },
  args: ['--hide-scrollbars'],
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: `${OUT}/activate_screen.png` });
const dbg = await page.evaluate(() => ({
  ls: { ...localStorage },
  text: (document.body.innerText || '').slice(0, 160).replace(/\n/g, ' | '),
  script: Array.from(document.querySelectorAll('script')).map((s) => s.src).join(','),
}));
console.log('state:', JSON.stringify(dbg));
console.log('shot: activate_screen');

await page.evaluate(() => {
  const i = document.querySelector('input.input.mono');
  if (i) {
    i.value = '98c36678-2262ee21';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }
});
await new Promise((r) => setTimeout(r, 300));

const clicked = await page.evaluate(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) =>
    (x.textContent || '').includes('手机扫码激活'),
  );
  if (b) {
    b.click();
    return true;
  }
  return false;
});
console.log('clicked qr button:', clicked);

await new Promise((r) => setTimeout(r, 1800));
await page.screenshot({ path: `${OUT}/activate_qr.png` });
console.log('shot: activate_qr');

await browser.close();
