import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../desktop/', import.meta.url);
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  await page.setContent('<style>html,body{margin:0;background:transparent}svg{display:block}</style>' + await readFile(new URL('icon.svg', root), 'utf8'));
  const png = await page.screenshot({ omitBackground: true });
  await writeFile(new URL('icon.png', root), png);
  // ICO entries may contain a PNG payload; zero width/height denote 256 pixels.
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
  header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
  await writeFile(new URL('icon.ico', root), Buffer.concat([header, png]));
} finally { await browser.close(); }
