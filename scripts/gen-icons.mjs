// Render PNG app icons from public/icons/hot-spring.svg (the 열탕 favicon) with the preinstalled Playwright Chromium.
// usage: node scripts/gen-icons.mjs
import { copyFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const svg = readFileSync(new URL('../public/icons/hot-spring.svg', import.meta.url), 'utf8');
const out = (name) => new URL(`../public/icons/${name}`, import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
// [크기, 파일, 여백 비율] — 홈 화면 아이콘은 흰 바탕 위에 둡니다. maskable은 안전 영역(가운데 80%) 안에 들어가도록 여백을 더 둡니다.
for (const [size, name, pad] of [[180, 'apple-touch-icon.png', 0.06], [192, 'icon-192.png', 0.06], [512, 'icon-512.png', 0.06], [512, 'icon-maskable-512.png', 0.16]]) {
  await page.setViewportSize({ width: size, height: size });
  const inner = Math.round(size * (1 - pad * 2));
  await page.setContent(`<body style="margin:0;background:#FFFFFF;display:grid;place-items:center;width:${size}px;height:${size}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</body>`);
  await page.screenshot({ path: out(name), omitBackground: false });
}
await browser.close();
// iOS는 링크 태그가 없을 때 루트의 /apple-touch-icon.png도 찾습니다.
copyFileSync(out('apple-touch-icon.png'), new URL('../public/apple-touch-icon.png', import.meta.url).pathname);
console.log('icons written');
