import puppeteer from 'puppeteer-core';

const OUT = 'D:/dev/icypanel/.workbuddy/shots';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  defaultViewport: { width: 1360, height: 840 },
  args: ['--hide-scrollbars'],
});
const page = await browser.newPage();
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 800));

// 用真实键盘输入，确保 React 受控组件拿到值
const input = await page.$('input.input.mono');
await input.click();
await page.keyboard.type('98c36678-2262ee21', { delay: 12 });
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
console.log('clicked:', clicked);

await new Promise((r) => setTimeout(r, 1500));
const state = await page.evaluate(() => ({
  text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 260),
  hasModal: !!document.querySelector('.mask'),
  qr: !!document.querySelector('.qr-box img'),
}));
console.log('hasModal:', state.hasModal, '| qrImg:', state.qr);
console.log(state.text.replace(/\n/g, ' | '));

await page.screenshot({ path: `${OUT}/qr_modal.png` });
console.log('saved qr_modal.png');
await browser.close();
