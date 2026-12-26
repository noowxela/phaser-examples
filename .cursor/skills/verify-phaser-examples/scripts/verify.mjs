#!/usr/bin/env node
// Verification helper for phaser-examples (static Phaser 2 gallery + games).
//
//   node .cursor/skills/verify-phaser-examples/scripts/verify.mjs launch
//   node .cursor/skills/verify-phaser-examples/scripts/verify.mjs doctor
//   node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive <gallery|sections|admin|play|checks>
//   node .cursor/skills/verify-phaser-examples/scripts/verify.mjs cleanup
//
// Serves the repo root with python3 -m http.server on 127.0.0.1:4410 and drives headless Chrome (Playwright).
// Env: PORT (default 4410), PLAYWRIGHT (path to playwright index.mjs).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const RUN = '/tmp/verify-phaser-examples-run';
const EV = '/tmp/verify-phaser-examples-evidence';
const PORT = Number(process.env.PORT || 4410);
const BASE = `http://127.0.0.1:${PORT}/`;
const [cmd, arg] = process.argv.slice(2);
const log = (...a) => console.log(...a);
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portOpen = (port) => new Promise((res) => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); });

async function loadChromium() {
  const tries = [process.env.PLAYWRIGHT, 'playwright', '/workspace/verify-tools/node_modules/playwright/index.mjs'].filter(Boolean);
  for (const t of tries) {
    try {
      let spec = t;
      if (!t.startsWith('/') && !t.startsWith('file:')) { try { spec = createRequire(path.join(ROOT, 'package.json')).resolve(t); } catch {} }
      const m = await import(spec.startsWith('/') ? pathToFileURL(spec).href : spec);
      const c = m.chromium || m.default?.chromium;
      if (c) return c;
    } catch {}
  }
  throw new Error('Playwright not found; set PLAYWRIGHT=/path/to/playwright/index.mjs');
}

async function launch() {
  fs.mkdirSync(RUN, { recursive: true });
  fs.mkdirSync(EV, { recursive: true });
  if (await portOpen(PORT)) throw new Error(`port ${PORT} busy; run cleanup or set PORT`);
  const p = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', ROOT], {
    detached: true, stdio: ['ignore', fs.openSync(path.join(RUN, 'server.log'), 'w'), fs.openSync(path.join(RUN, 'server.log'), 'a')],
  });
  p.unref();
  fs.writeFileSync(path.join(RUN, 'server.pid'), String(p.pid));
  for (let i = 0; i < 40 && !(await portOpen(PORT)); i++) await sleep(250);
  log(`static server pid ${p.pid} on ${BASE}`);
}

async function withPage(fn) {
  const chromium = await loadChromium();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const rec = { consoleErrors: [], failed: [] };
  page.on('console', (m) => { if (m.type() === 'error') rec.consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => rec.consoleErrors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) rec.failed.push(`${r.status()} ${r.url()}`); });
  try { return await fn(page, rec, context); } finally { await browser.close(); }
}
const shot = (page, name) => page.screenshot({ path: path.join(EV, `${name}.png`) });
const save = (name, data) => fs.writeFileSync(path.join(EV, `${name}.json`), JSON.stringify(data, null, 2));
async function openGallery(page, query = '') {
  await page.goto(BASE + 'games/index.html' + query);
  await page.locator('#game-list .game-wrap').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
}
const visibleCards = (page) => page.locator('#game-list .game-wrap').evaluateAll((els) => els.filter((e) => e.offsetParent !== null && getComputedStyle(e).display !== 'none').length);
const counts = async (page) => ({
  ngames: (await page.locator('#ngames').innerText()).trim(),
  visible: await visibleCards(page),
  all: (await page.locator('#section-count-all').innerText()).trim(),
  ready: (await page.locator('#section-count-ready').innerText()).trim(),
  comingSoon: (await page.locator('#section-count-coming-soon').innerText()).trim(),
  dummy: (await page.locator('#section-count-dummy').innerText()).trim(),
});

async function doctor() {
  if (!(await portOpen(PORT))) return fail(`nothing on ${PORT}; run launch`);
  const root = await fetch(BASE);
  const gal = await fetch(BASE + 'games/index.html');
  log(`GET / -> ${root.status}; GET /games/index.html -> ${gal.status}`);
  if (gal.status !== 200) fail('gallery not served');
  await withPage(async (page, rec) => {
    await page.goto(BASE);
    await page.waitForURL(/games\/index\.html/, { timeout: 15000 });
    await page.locator('#game-list .game-wrap').first().waitFor({ timeout: 20000 });
    const c = await counts(page);
    log(`redirected to ${page.url()}; counts ${JSON.stringify(c)}`);
    if (!(c.visible > 0)) fail('no cards rendered');
    if (rec.failed.length) log('failed requests:', rec.failed.join('; '));
    if (rec.consoleErrors.length) log('console errors:', rec.consoleErrors.join(' | '));
    save('doctor', { url: page.url(), counts: c, failed: rec.failed, consoleErrors: rec.consoleErrors });
    await shot(page, 'doctor-gallery');
  });
  if (!process.exitCode) log('doctor OK');
}

const drives = {
  async gallery(page, rec) {
    await page.goto(BASE);
    await page.waitForURL(/games\/index\.html/, { timeout: 15000 });
    await page.locator('#game-list .game-wrap').first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const c = await counts(page);
    const urls = await page.locator('#game-list .screenshot').evaluateAll((els) => els.map((e) => (getComputedStyle(e).backgroundImage.match(/url\(["']?(.*?)["']?\)/) || [])[1]).filter(Boolean));
    const statuses = await Promise.all([...new Set(urls)].map(async (u) => [u, (await fetch(u)).status]));
    const imgs = { cards: urls.length, unique: statuses.length, broken: statuses.filter(([, s]) => s !== 200).map(([u, s]) => s + ' ' + u) };
    const firstLink = await page.locator('#game-list .game-wrap:not(.coming-soon):not(.dummy) a.link-wrap').first().getAttribute('href');
    await shot(page, 'gallery-all');
    const out = { redirectedTo: page.url(), counts: c, screenshots: imgs, firstReadyLink: firstLink, failed: rec.failed, consoleErrors: rec.consoleErrors };
    save('gallery', out); log(JSON.stringify(out));
    if (imgs.broken.length) fail(`${imgs.broken} broken screenshots`);
    if (!firstLink || !/games\/ready\//.test(firstLink)) fail('ready card link does not point at games/ready/');
  },
  async sections(page, rec) {
    await openGallery(page);
    const out = { all: await counts(page) };
    for (const s of ['ready', 'coming-soon', 'dummy']) {
      await page.locator(`#section-tab-${s}`).click();
      await page.waitForTimeout(500);
      const sections = await page.locator('#game-list .game-wrap').evaluateAll((els) => els.filter((e) => e.offsetParent !== null && getComputedStyle(e).display !== 'none').map((e) => e.dataset.section));
      out[s] = { visible: sections.length, sectionsSeen: [...new Set(sections)], stored: await page.evaluate(() => localStorage.getItem('phaser-examples-section-tab')) };
      await shot(page, `sections-${s}`);
      if (sections.some((x) => x !== s)) fail(`tab ${s} shows cards from other sections`);
    }
    // version filter on the All tab
    await page.locator('#section-tab-all').click();
    const versions = await page.locator('#version-select option').evaluateAll((els) => els.map((e) => e.value));
    const v = versions.find((x) => x !== 'all');
    if (v) {
      await page.selectOption('#version-select', v);
      await page.waitForTimeout(500);
      const seen = await page.locator('#game-list .game-wrap').evaluateAll((els) => els.filter((e) => e.offsetParent !== null && getComputedStyle(e).display !== 'none').map((e) => e.dataset.phaserVersion));
      out.versionFilter = { picked: v, visible: seen.length, versionsSeen: [...new Set(seen)] };
      await page.selectOption('#version-select', 'all');
    }
    out.failed = rec.failed; out.consoleErrors = rec.consoleErrors;
    save('sections', out); log(JSON.stringify(out));
  },
  async admin(page, rec) {
    await openGallery(page, '');
    await page.locator('#section-tab-coming-soon').click();
    await page.waitForTimeout(400);
    const card = page.locator('#game-list .game-wrap.coming-soon').first();
    const link = card.locator('a.admin-play-link').first();
    const before = { bodyAdmin: await page.evaluate(() => document.body.classList.contains('admin-mode')), linkVisible: await link.isVisible().catch(() => false), menu: (await page.locator('#page-menu-label').innerText()).trim() };
    await shot(page, 'admin-off');
    await page.locator('#page-menu-btn').click();
    await page.locator('label.page-menu-toggle-row', { has: page.locator('#admin-mode-toggle') }).locator('.toggle-slider').click(); // the checkbox itself is visually hidden
    await page.waitForTimeout(400);
    const after = { bodyAdmin: await page.evaluate(() => document.body.classList.contains('admin-mode')), linkVisible: await link.isVisible().catch(() => false), href: await link.getAttribute('href'), menu: (await page.locator('#page-menu-label').innerText()).trim(), stored: await page.evaluate(() => localStorage.getItem('phaser-examples-admin-mode')) };
    await page.keyboard.press('Escape');
    await shot(page, 'admin-on');
    const out = { before, after, failed: rec.failed, consoleErrors: rec.consoleErrors };
    save('admin', out); log(JSON.stringify(out));
    if (before.linkVisible) fail('coming-soon play link visible without admin mode');
    if (!after.bodyAdmin || !after.linkVisible) fail('admin mode did not enable coming-soon play links');
  },
  async play(page, rec) {
    await openGallery(page);
    await page.locator('#section-tab-ready').click();
    await page.waitForTimeout(400);
    const card = page.locator('#game-ready-run, #ready-run').first();
    const target = (await card.count()) ? card : page.locator('#game-list .game-wrap[data-section="ready"]').first();
    const href = await target.locator('a.link-wrap').first().getAttribute('href');
    const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 15000 }), target.locator('a.link-wrap').first().click()]);
    const perr = [];
    popup.on('pageerror', (e) => perr.push(e.message.slice(0, 200)));
    popup.on('response', (r) => { if (r.status() >= 400) perr.push(`${r.status()} ${r.url()}`); });
    await popup.waitForLoadState('load');
    await popup.waitForTimeout(4000);
    const canvas = await popup.locator('canvas').count();
    const size = canvas ? await popup.locator('canvas').first().evaluate((c) => [c.width, c.height]) : null;
    const phaser = await popup.evaluate(() => (window.Phaser && window.Phaser.VERSION) || null);
    await popup.screenshot({ path: path.join(EV, 'play-ready-game.png') });
    const out = { href, opened: popup.url(), canvas, canvasSize: size, phaserVersion: phaser, errors: perr };
    save('play', out); log(JSON.stringify(out));
    if (!canvas) fail('game page rendered no canvas');
    if (perr.some((e) => /^404/.test(e))) fail('game page has 404s');
  },
  async checks() {
    const r = spawnSync('node', ['scripts/check-gallery.mjs'], { cwd: ROOT, encoding: 'utf8' });
    const out = { 'node scripts/check-gallery.mjs': { exit: r.status, output: (r.stdout + r.stderr).trim() } };
    log(out['node scripts/check-gallery.mjs'].output);
    if (r.status !== 0) fail('check-gallery failed');
    save('checks', out);
  },
};

async function cleanup() {
  const f = path.join(RUN, 'server.pid');
  if (fs.existsSync(f)) { const pid = Number(fs.readFileSync(f, 'utf8')); try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} } }
  await sleep(800);
  fs.rmSync(RUN, { recursive: true, force: true });
  log(`cleanup: port ${PORT} open=${await portOpen(PORT)}; evidence kept: ${fs.existsSync(EV) ? fs.readdirSync(EV).join(', ') : '(none)'}`);
}

try {
  if (cmd === 'launch') await launch();
  else if (cmd === 'doctor') await doctor();
  else if (cmd === 'cleanup') await cleanup();
  else if (cmd === 'drive' && drives[arg]) {
    if (arg === 'checks') await drives.checks();
    else await withPage((p, rec, ctx) => drives[arg](p, rec, ctx));
    if (!process.exitCode) log(`drive ${arg} OK`);
  } else { console.error('usage: verify.mjs launch | doctor | drive <gallery|sections|admin|play|checks> | cleanup'); process.exitCode = 2; }
} catch (e) { fail(e.stack || e.message); }
