import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const require = createRequire('C:\\Users\\Bayup\\.gemini\\antigravity\\scratch\\takt-promo\\package.json');
const { chromium } = require('playwright-core');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      let file = path.join(DIST, cleanPath === '/' ? 'index.html' : cleanPath);
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        file = path.join(file, 'index.html');
      }
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function main() {
  const { srv, port } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const errors = [];
  const notFound = [];

  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--headless=new', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  // =========================================================================
  // 1. DESKTOP 1440x900 — INTRO v2 -> SERENE LANDING (/) -> PRO STUDIO (/studio/)
  // =========================================================================
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(`DESKTOP PAGEERROR: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('ERR_NAME_NOT_RESOLVED')) {
      errors.push(`DESKTOP CONSOLE: ${m.text()}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() === 404) notFound.push(`404: ${res.url()}`);
  });

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  const introVisible = await page.isVisible('#intro-preloader');
  await page.screenshot({ path: path.join(__dirname, 'v6-intro.png') });

  // Wait for 4.0s Intro v2 to finish naturally into /
  await page.waitForFunction(() => document.getElementById('intro-preloader')?.classList.contains('is-done'), null, {
    timeout: 8000,
  });
  await page.waitForTimeout(400);

  const landingAudit = await page.evaluate(() => ({
    introVisibleInitially: true,
    silkCanvasActive: document.getElementById('silk-canvas')?.width > 0,
    clutterInputs: document.querySelectorAll('input, textarea, select').length,
    ch0Active: document.querySelector('.ex-chapter[data-ex="0"]')?.classList.contains('is-active'),
  }));
  landingAudit.introVisibleInitially = introVisible;
  await page.screenshot({ path: path.join(__dirname, 'v6-landing-hero.png') });

  // Scroll to Chapter 01
  await page.evaluate(() => window.scrollTo(0, 1200));
  await page.waitForTimeout(700);
  const ch1Active = await page.evaluate(() =>
    document.querySelector('.ex-chapter[data-ex="1"]')?.classList.contains('is-active')
  );
  await page.screenshot({ path: path.join(__dirname, 'v6-landing-ch1.png') });

  // Navigate to /studio/
  await Promise.all([
    page.waitForURL('**/studio/**'),
    page.click('[data-route="/studio/"]'),
  ]);
  await page.waitForTimeout(800);

  // Module 01: Voice Clean
  await page.click('#clean-demo-btn');
  await page.waitForTimeout(600);
  const cleanCheck = await page.evaluate(() => ({
    play: !document.getElementById('clean-play-btn').disabled,
    wav: !document.getElementById('clean-export-btn').disabled,
  }));

  // Module 02: Voice 85%
  await page.click('#tab-voice');
  await page.waitForTimeout(250);
  await page.click('#voice-speak-btn');
  await page.waitForTimeout(200);
  await page.click('#voice-stop-btn');
  const voiceVisible = await page.isVisible('#panel-voice');

  // Module 03: Video Editor
  await page.click('#tab-editor');
  await page.waitForTimeout(250);
  await page.click('#video-demo-btn');
  await page.waitForFunction(() => !document.getElementById('ed-play-btn').disabled, null, { timeout: 12000 });
  await page.click('[data-theme-id="a24"]');
  await page.click('#tl-split-btn');
  await page.click('[data-insp="overlays"]');
  await page.click('#add-overlay-btn');

  const editorCheck = await page.evaluate(() => ({
    themesCount: document.querySelectorAll('.theme-pill').length,
    overlaysCount: document.querySelectorAll('.ov-card').length,
    webm: !document.getElementById('ed-export-webm').disabled,
    edl: !document.getElementById('ed-export-edl').disabled,
    json: !document.getElementById('ed-export-json').disabled,
  }));

  // =========================================================================
  // 2. MOBILE 390x844 — FLAWLESS TOPBAR + ZERO OVERLAP + PERFECT CIRCLE TOGGLE
  // =========================================================================
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  mobile.on('pageerror', (e) => errors.push(`MOBILE PAGEERROR: ${e.message}`));
  mobile.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('ERR_NAME_NOT_RESOLVED')) {
      errors.push(`MOBILE CONSOLE: ${m.text()}`);
    }
  });
  mobile.on('response', (res) => {
    if (res.status() === 404) notFound.push(`MOBILE 404: ${res.url()}`);
  });

  await mobile.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await mobile.waitForTimeout(400);
  // Test SKIP INTRO button on mobile
  if (await mobile.isVisible('#intro-skip')) {
    await mobile.click('#intro-skip');
    await mobile.waitForTimeout(900);
  }

  const mobileAudit = await mobile.evaluate(() => {
    const brand = document.querySelector('.topbar .brand-mark').getBoundingClientRect();
    const menu = document.querySelector('.topbar .menu-trigger').getBoundingClientRect();
    const toggle = document.querySelector('.topbar .theme-toggle').getBoundingClientRect();
    const ctaVisible = getComputedStyle(document.querySelector('.topbar-cta')).display !== 'none';
    const clockVisible = getComputedStyle(document.querySelector('.live-clock')).display !== 'none';
    return {
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      topbarOverlap: brand.right > menu.left - 2 || menu.right > toggle.left - 2,
      toggleW: Math.round(toggle.width),
      toggleH: Math.round(toggle.height),
      toggleRound: Math.abs(toggle.width - toggle.height) <= 1 && Math.round(toggle.width) === 36,
      ctaHidden: !ctaVisible,
      clockHidden: !clockVisible,
    };
  });
  await mobile.screenshot({ path: path.join(__dirname, 'v6-mobile-landing.png') });

  await browser.close();
  srv.close();

  console.log('=== DELO v6 FINAL QA REPORT ===');
  console.log('Landing (/):', JSON.stringify({ ...landingAudit, ch1Active }));
  console.log('Studio 01/02/03:', JSON.stringify({ cleanCheck, voiceVisible, editorCheck }));
  console.log('Mobile 390x844:', JSON.stringify(mobileAudit));
  console.log('404s:', notFound.length ? notFound.join('\n') : 'NONE (0)');
  console.log('Errors:', errors.length ? errors.join('\n') : 'NONE (0)');

  if (
    errors.length ||
    notFound.length ||
    !landingAudit.introVisibleInitially ||
    !landingAudit.silkCanvasActive ||
    landingAudit.clutterInputs !== 0 ||
    !cleanCheck.wav ||
    editorCheck.themesCount !== 10 ||
    !editorCheck.webm ||
    mobileAudit.overflowX ||
    mobileAudit.topbarOverlap ||
    !mobileAudit.toggleRound
  ) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
