#!/usr/bin/env node
// 帧时间基准测试：Playwright 无头 Chromium + SwiftShader 软件渲染。
// 绝对时间取决于这台机器（没有 GPU），请在同一台机器上交替对比。
//
//   node scripts/bench.mjs                         构建（如有）并运行全部场景
//   node scripts/bench.mjs --no-build --runs 3
//   node scripts/bench.mjs --profile --no-build    V8 CPU 分析
//   node scripts/bench.mjs --ab /tmp/base --runs 3 与原版成品目录交替对比
//   node scripts/bench.mjs --visual /tmp/base --out /tmp/shots  截图逐像素对比
// 其他：--json <文件>、--dir <成品目录>、--scenario <名称>
// 需要 Playwright：PLAYWRIGHT_MODULE=/path/to/playwright，或 npm i --no-save playwright && npx playwright install chromium
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* CONFIG_START */
const CONFIG = {
  dir: '.',
  build: null,
  viewport: { width: 960, height: 540 },
  settle: 2000,
  scenarios: [
    {
      name: 'flappy',
      path: '/games/ready/flappy-bird/',
      ready: async p => { await p.waitForSelector('canvas', { timeout: 60000 }); },
      drive: async (p, h) => {
        await p.click('canvas');
        for (let i = 0; i < 25; i++) { await p.keyboard.press('Space'); await h.waitFrames(p, 8); }
      },
      visualSteps: 60,
    },
    {
      name: 'jtetris',
      path: '/games/ready/jtetris/',
      ready: async p => { await p.waitForSelector('canvas', { timeout: 60000 }); },
      drive: async (p, h) => {
        await p.mouse.click(480, 312); // PLAY on the menu
        await p.waitForTimeout(2500);
        for (let i = 0; i < 30; i++) { await p.keyboard.press(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'][i % 4]); await h.waitFrames(p, 6); }
      },
      visualSteps: 60,
    },
  ],
};
/* CONFIG_END */

const argv = process.argv.slice(2);
const flag = n => argv.includes('--' + n);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const profiling = flag('profile');
const visualDir = opt('visual');
const baseDir = opt('ab') || visualDir;
const runs = profiling ? 1 : Math.max(1, Number(opt('runs', baseDir ? 3 : 1)));
const outDir = path.resolve(opt('out', path.join(os.tmpdir(), 'frame-bench')));

function loadPlaywright() {
  const req = createRequire(path.join(ROOT, 'package.json'));
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core', '@playwright/test',
    path.join(os.homedir(), '.local/lib/node_modules/playwright'),
    '/usr/lib/node_modules/playwright', '/usr/local/lib/node_modules/playwright',
    '/workspace/verify-tools/node_modules/playwright'].filter(Boolean);
  let fallback = null;
  for (const t of tries) {
    let pw;
    try { pw = req(t); } catch { continue; }
    if (!pw?.chromium) continue;
    fallback ??= pw;
    try { if (process.env.CHROME || fs.existsSync(pw.chromium.executablePath())) return pw; } catch {}
  }
  if (fallback) return fallback;
  throw new Error('找不到 Playwright。请运行 npm i --no-save playwright && npx playwright install chromium，或设置 PLAYWRIGHT_MODULE。');
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.geojson': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.ktx2': 'image/ktx2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

function detectPrefix(dir) {
  if (CONFIG.prefix !== undefined) return CONFIG.prefix;
  try {
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    for (const m of html.matchAll(/(?:src|href)=["']\/([^/"']+)\/([^"'?#]+)/g)) {
      if (!fs.existsSync(path.join(dir, m[1], m[2])) && fs.existsSync(path.join(dir, m[2]))) return '/' + m[1] + '/';
    }
  } catch {}
  return '/';
}

function serve(dir) {
  dir = path.resolve(dir);
  const prefix = detectPrefix(dir);
  const server = http.createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (p === '/favicon.ico' && !fs.existsSync(path.join(dir, 'favicon.ico'))) { res.writeHead(204); return res.end(); }
      if (prefix !== '/' && (p + '/').startsWith(prefix)) p = '/' + p.slice(prefix.length);
      let file = path.resolve(dir, '.' + p);
      if (file !== dir && !file.startsWith(dir + path.sep)) { res.writeHead(403); return res.end(); }
      let st = await fsp.stat(file).catch(() => null);
      if (st?.isDirectory()) {
        if (!p.endsWith('/')) {
          const u = new URL(req.url, 'http://localhost');
          res.writeHead(301, { Location: u.pathname + '/' + u.search }); return res.end();
        }
        file = path.join(file, 'index.html');
        st = await fsp.stat(file).catch(() => null);
      }
      if (!st) { res.writeHead(404); return res.end('not found'); }
      const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
      const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (range) {
        const start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
        const end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
        if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
        res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size });
        return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (e) { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      dir, prefix,
      url: 'http://127.0.0.1:' + server.address().port + prefix.replace(/\/$/, ''),
      close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }),
    }));
  });
}

function instrument({ visual, syncGpu }) {
  const realNow = performance.now.bind(performance);
  const B = window.__bench = {
    firstFrame: null, draws: 0, glDraws: 0, canvasDraws: 0, triangles: 0,
    recording: false, frames: [], renderIntervals: [], cpu: [], drawCounts: [],
    pendingCpu: 0, last: null, lastRender: null, visual,
  };
  const syncContexts = new Set();
  const syncPixels = new Uint8Array(4);
  const count = (ctx, kind, tris = 0) => {
    if (syncGpu && kind === 'gl') syncContexts.add(ctx);
    const c = ctx.canvas;
    if (!c || (typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement && !c.isConnected)) return;
    B.draws++;
    if (kind === 'gl') B.glDraws++; else B.canvasDraws++;
    B.triangles += tris;
    if (B.firstFrame === null) B.firstFrame = realNow();
  };
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    const methods = {
      drawArrays: a => [a[1], a[2], 1],
      drawElements: a => [a[0], a[1], 1],
      drawArraysInstanced: a => [a[0], a[2], a[3]],
      drawElementsInstanced: a => [a[0], a[1], a[4]],
    };
    for (const [name, info] of Object.entries(methods)) {
      const orig = C.prototype[name];
      if (!orig) continue;
      C.prototype[name] = function (...a) {
        const [mode, n, instances] = info(a);
        const tris = mode === 4 ? n / 3 : (mode === 5 || mode === 6) ? Math.max(0, n - 2) : 0;
        count(this, 'gl', tris * instances);
        return orig.apply(this, a);
      };
    }
  }
  for (const name of ['fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'drawImage', 'putImageData', 'fillText', 'strokeText']) {
    const P = window.CanvasRenderingContext2D?.prototype;
    if (!P?.[name]) continue;
    const orig = P[name];
    P[name] = function (...a) { count(this, '2d'); return orig.apply(this, a); };
  }

  let schedule = window.requestAnimationFrame.bind(window);
  let unschedule = window.cancelAnimationFrame.bind(window);
  if (visual) {
    let seed = 0x12345678;
    Math.random = () => {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    let vt = 1000, nextId = 1;
    const epoch = Date.UTC(2027, 0, 4, 2, 0, 0);
    let queue = new Map();
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...a) { if (a.length) super(...a); else super(epoch + vt); }
      static now() { return epoch + vt; }
    }
    window.Date = FixedDate;
    performance.now = () => vt;
    schedule = cb => { const id = nextId++; queue.set(id, cb); return id; };
    unschedule = id => { queue.delete(id); };
    B.manual = false;
    B.step = (n = 1) => {
      for (let i = 0; i < n; i++) {
        vt += 1000 / 60;
        const q = queue; queue = new Map();
        for (const cb of q.values()) {
          try { cb(vt); } catch (e) { setTimeout(() => { throw e; }); }
        }
      }
    };
    const pump = () => { if (!B.manual) B.step(1); setTimeout(pump, 50); };
    setTimeout(pump, 50);
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}';
      document.documentElement.appendChild(s);
    });
  }

  window.requestAnimationFrame = function (cb) {
    return schedule(t => {
      const start = realNow();
      try { return cb(t); } finally {
        B.pendingCpu += realNow() - start;
        // Optionally wait for queued GPU work so frame intervals include software rendering.
        if (syncGpu && B.recording && syncContexts.size) {
          for (const gl of syncContexts) {
            if (gl.isContextLost()) continue;
            const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
            const previous = webgl2 ? gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) : gl.getParameter(gl.FRAMEBUFFER_BINDING);
            const binding = webgl2 ? gl.READ_FRAMEBUFFER : gl.FRAMEBUFFER;
            gl.bindFramebuffer(binding, null);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPixels);
            gl.bindFramebuffer(binding, previous);
          }
          syncContexts.clear();
        }
      }
    });
  };
  window.cancelAnimationFrame = id => unschedule(id);

  let prevDraws = 0;
  const monitor = t => {
    const d = B.draws - prevDraws;
    if (B.recording && B.last !== null) {
      B.frames.push(t - B.last);
      B.cpu.push(B.pendingCpu);
      B.drawCounts.push(d);
      if (d > 0) {
        if (B.lastRender !== null) B.renderIntervals.push(t - B.lastRender);
        B.lastRender = t;
      }
    }
    B.pendingCpu = 0;
    prevDraws = B.draws;
    B.last = B.recording ? t : null;
    schedule(monitor);
  };
  schedule(monitor);
  B.begin = () => {
    B.frames = []; B.renderIntervals = []; B.cpu = []; B.drawCounts = [];
    B.last = null; B.lastRender = null; B.pendingCpu = 0; prevDraws = B.draws;
    B.recording = true;
    B.startTotals = { draws: B.draws, gl: B.glDraws, canvas: B.canvasDraws, triangles: B.triangles, time: realNow() };
  };
  B.end = () => {
    B.recording = false;
    return {
      frames: B.frames, renderIntervals: B.renderIntervals, cpu: B.cpu, drawCounts: B.drawCounts,
      draws: B.draws - B.startTotals.draws, glDraws: B.glDraws - B.startTotals.gl,
      canvasDraws: B.canvasDraws - B.startTotals.canvas, triangles: B.triangles - B.startTotals.triangles,
      duration: realNow() - B.startTotals.time,
    };
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
}
const median = a => {
  const v = a.filter(x => typeof x === 'number' && Number.isFinite(x)).sort((x, y) => x - y);
  if (!v.length) return null;
  return v.length % 2 ? v[(v.length - 1) >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
const round = x => typeof x === 'number' ? Math.round(x * 100) / 100 : x;

function helpers(page) {
  const W = CONFIG.viewport.width, H = CONFIG.viewport.height;
  const frame = async () => {
    await page.evaluate(() => {
      if (window.__bench.visual) { window.__bench.step(1); return; }
      return new Promise(r => requestAnimationFrame(() => r()));
    });
  };
  const h = {
    W, H, sleep, frame,
    async drag(p, dx, dy, steps = 12, { button = 'left', x = W / 2, y = H / 2 } = {}) {
      await p.mouse.move(x, y);
      await p.mouse.down({ button });
      for (let i = 1; i <= steps; i++) {
        await p.mouse.move(x + dx * i / steps, y + dy * i / steps);
        await frame();
      }
      await p.mouse.up({ button });
      await frame();
    },
    async wheel(p, dy, times = 1) {
      await p.mouse.move(W / 2, H / 2);
      for (let i = 0; i < times; i++) {
        await p.mouse.wheel(0, dy);
        for (let j = 0; j < 3; j++) await frame();
      }
    },
    async hold(p, key, frames = 12) {
      await p.keyboard.down(key);
      try { for (let i = 0; i < frames; i++) await frame(); }
      finally { await p.keyboard.up(key); }
    },
    async waitFrames(p, n = 20) { for (let i = 0; i < n; i++) await frame(); },
    async move(p, frames = 16) {
      for (let i = 0; i < frames; i++) {
        const a = i / frames * Math.PI * 2;
        await p.mouse.move(W / 2 + Math.cos(a) * W / 4, H / 2 + Math.sin(a) * H / 4);
        await frame();
      }
    },
  };
  return h;
}

function summarizeProfile(profile) {
  const nodes = new Map(profile.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const self = new Map(), total = new Map();
  let all = 0;
  const key = n => {
    const f = n.callFrame;
    const file = (f.url || '').replace(/^https?:\/\/[^/]+/, '');
    return (f.functionName || '(anonymous)') + (file ? ' ' + file + ':' + (f.lineNumber + 1) + ':' + (f.columnNumber + 1) : '');
  };
  for (let i = 0; i < (profile.samples || []).length; i++) {
    const id = profile.samples[i], dt = (profile.timeDeltas?.[i] || 0) / 1000;
    all += dt;
    const n = nodes.get(id);
    if (!n) continue;
    const k = key(n);
    self.set(k, (self.get(k) || 0) + dt);
    const seen = new Set();
    for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
      const kk = key(nodes.get(cur));
      if (!seen.has(kk)) { seen.add(kk); total.set(kk, (total.get(kk) || 0) + dt); }
    }
  }
  const top = m => [...m].filter(([k]) => !['(idle)', '(root)'].includes(k)).sort((a, b) => b[1] - a[1]).slice(0, 30)
    .map(([name, ms]) => ({ name, ms: round(ms), percent: round(100 * ms / (all || 1)) }));
  return { totalMs: round(all), idleMs: round(self.get('(idle)') || 0), self: top(self), inclusive: top(total) };
}

const sha = data => createHash('sha256').update(data).digest('hex');
const fingerprints = new Map();

function fingerprint(dir) {
  if (fingerprints.has(dir)) return fingerprints.get(dir);
  const h = createHash('sha256');
  let count = 0;
  const walk = (rel) => {
    const entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const child = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(child);
      else if (e.isFile() && /\.(html|js|mjs)$/i.test(e.name)) {
        h.update(child + '\0');
        h.update(sha(fs.readFileSync(path.join(dir, child))));
        count++;
      }
    }
  };
  walk('');
  const value = { sha256: h.digest('hex'), files: count };
  fingerprints.set(dir, value);
  return value;
}

function servedFile(server, url) {
  let p = decodeURIComponent(new URL(url).pathname);
  if (server.prefix !== '/' && (p + '/').startsWith(server.prefix)) p = '/' + p.slice(server.prefix.length);
  if (p.endsWith('/')) p += 'index.html';
  return path.resolve(server.dir, '.' + p);
}

async function assertServed(server, url, body) {
  const file = servedFile(server, url);
  if (!file.startsWith(server.dir + path.sep)) throw new Error('Unexpected served path: ' + url);
  const expected = await fsp.readFile(file).catch(() => null);
  if (!expected) return;
  const actual = body ?? Buffer.from(await (await fetch(url, { cache: 'no-store' })).arrayBuffer());
  if (sha(actual) !== sha(expected)) {
    throw new Error('Served content mismatch: ' + url + ' does not match ' + file);
  }
}

async function verifyServer(server, scenario, label) {
  const entry = server.url + scenario.path;
  const response = await fetch(entry, { cache: 'no-store' });
  if (!response.ok) throw new Error('Cannot load ' + entry + ': HTTP ' + response.status);
  const html = Buffer.from(await response.arrayBuffer());
  await assertServed(server, response.url, html);
  for (const m of html.toString('utf8').matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    const u = new URL(m[1], response.url);
    if (u.origin === new URL(server.url).origin && fs.existsSync(servedFile(server, u.href))) await assertServed(server, u.href);
  }
  const fp = fingerprint(server.dir);
  console.error('Serving ' + label + ': ' + server.url + ' sha256=' + fp.sha256 + ' (' + server.dir + ')');
  return fp;
}

async function open(browser, server, scenario, visual = false) {
  const context = await browser.newContext({
    viewport: CONFIG.viewport, deviceScaleFactor: 1, locale: CONFIG.locale || 'en-US',
    timezoneId: 'Asia/Kuala_Lumpur', serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  const contentChecks = [];
  page.on('response', r => {
    const type = r.request().resourceType();
    if ((type === 'document' || type === 'script') && r.ok() && new URL(r.url()).origin === new URL(server.url).origin) {
      const check = r.body().then(body => assertServed(server, r.url(), body));
      check.catch(() => {});
      contentChecks.push(check);
    }
  });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('response', r => {
    if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url().replace(/^https?:\/\/127\.0\.0\.1:\d+/, ''));
  });
  try {
    if (CONFIG.offline) await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    if (CONFIG.init) await context.addInitScript(CONFIG.init);
    await context.addInitScript(instrument, { visual, syncGpu: !!CONFIG.syncGpu && !visual });
    const cdp = await context.newCDPSession(page);
    await page.goto(server.url + scenario.path, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction(() => window.__bench?.firstFrame !== null && window.__bench?.firstFrame !== undefined, null, { timeout: scenario.timeout || 60000 });
    if (scenario.ready) await scenario.ready(page);
    await sleep(scenario.settle ?? CONFIG.settle);
    if (scenario.setup) await scenario.setup(page, helpers(page));
    await Promise.all(contentChecks);
    return { context, page, cdp, errors, contentChecks };
  } catch (e) {
    console.error('Failed to open ' + scenario.path, errors.slice(0, 10));
    try {
      fs.mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: path.join(outDir, 'failed-' + scenario.name + '.png'), timeout: 5000 });
    } catch {}
    await context.close();
    throw e;
  }
}

async function runOne(browser, server, scenario, label) {
  const s = await open(browser, server, scenario, false);
  try {
    const { page, cdp } = s;
    const load = os.loadavg().map(round);
    if (profiling) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
      await cdp.send('Profiler.start');
    }
    await page.evaluate(() => window.__bench.begin());
    await scenario.drive(page, helpers(page));
    await sleep(100);
    const raw = await page.evaluate(() => ({ ...window.__bench.end(), firstFrame: window.__bench.firstFrame }));
    let profile = null;
    if (profiling) {
      const p = (await cdp.send('Profiler.stop')).profile;
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, scenario.name + '-' + label + '.cpuprofile');
      fs.writeFileSync(file, JSON.stringify(p));
      profile = summarizeProfile(p);
      console.log('\nCPU profile ' + scenario.name + ' (' + file + ')');
      console.log('total ms', profile.totalMs, 'idle ms', profile.idleMs);
      console.table(profile.self);
    }
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const rendered = raw.drawCounts.filter(x => x > 0);
    const result = {
      scenario: scenario.name, label, load,
      frames: raw.frames.length,
      p50: percentile(raw.frames, .5), p95: percentile(raw.frames, .95), p99: percentile(raw.frames, .99),
      longFrames: raw.frames.filter(x => x > 16.6).length,
      renderP50: percentile(raw.renderIntervals, .5), renderP95: percentile(raw.renderIntervals, .95),
      cpuP50: percentile(raw.cpu, .5), cpuP95: percentile(raw.cpu, .95),
      cpuTotal: raw.cpu.reduce((a, b) => a + b, 0),
      firstFrame: raw.firstFrame,
      heapMB: heap.usedSize / 1048576,
      drawsPerFrame: rendered.length ? raw.draws / rendered.length : 0,
      totalDraws: raw.draws, renderedFrames: rendered.length,
      duration: raw.duration,
      errors: [...new Set(s.errors)],
    };
    await Promise.all(s.contentChecks);
    result.served = { port: Number(new URL(server.url).port), ...fingerprint(server.dir) };
    for (const [k, v] of Object.entries(result)) result[k] = round(v);
    if (profile) result.profile = profile;
    console.log(JSON.stringify({ ...result, profile: undefined }));
    return result;
  } finally { await s.context.close(); }
}

const METRICS = ['p50', 'p95', 'p99', 'longFrames', 'renderP50', 'renderP95', 'cpuP50', 'cpuP95', 'cpuTotal', 'firstFrame', 'heapMB', 'drawsPerFrame'];

function aggregate(results) {
  const summary = {};
  for (const r of results) ((summary[r.scenario] ??= {})[r.label] ??= []).push(r);
  const out = {};
  for (const [sc, labels] of Object.entries(summary)) {
    out[sc] = {};
    const rows = [];
    for (const [label, rs] of Object.entries(labels)) {
      out[sc][label] = {};
      for (const m of METRICS) {
        const v = rs.map(r => r[m]).filter(Number.isFinite);
        out[sc][label][m] = { median: round(median(v)), min: v.length ? round(Math.min(...v)) : null, max: v.length ? round(Math.max(...v)) : null };
      }
      const loads = rs.map(r => r.load[0]);
      out[sc][label].load = [Math.min(...loads), Math.max(...loads)];
    }
    for (const m of METRICS) {
      const row = { metric: m };
      for (const label of Object.keys(labels)) {
        const v = out[sc][label][m];
        row[label] = v.median === null ? 'n/a' : v.median + ' [' + v.min + '–' + v.max + ']';
      }
      rows.push(row);
    }
    console.log('\n' + sc + ' — median [min–max]; times in ms');
    console.table(rows);
    for (const label of Object.keys(labels)) console.log(label + ' load average (1 min): ' + out[sc][label].load.join('–'));
  }
  return out;
}

async function diffImages(browser, a, b, diffPath) {
  const page = await browser.newPage();
  try {
    const r = await page.evaluate(async ({ a, b }) => {
      const load = async data => {
        const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        return { c, x, d: x.getImageData(0, 0, c.width, c.height) };
      };
      const A = await load(a), B = await load(b);
      if (A.c.width !== B.c.width || A.c.height !== B.c.height) return { error: 'size mismatch' };
      let changed = 0, significant = 0, max = 0;
      const out = A.x.createImageData(A.c.width, A.c.height);
      for (let i = 0; i < A.d.data.length; i += 4) {
        const d = Math.max(Math.abs(A.d.data[i] - B.d.data[i]), Math.abs(A.d.data[i + 1] - B.d.data[i + 1]), Math.abs(A.d.data[i + 2] - B.d.data[i + 2]));
        if (d) changed++;
        if (d > 8) significant++;
        if (d > max) max = d;
        out.data[i] = d ? 255 : A.d.data[i] / 4;
        out.data[i + 1] = d ? 0 : A.d.data[i + 1] / 4;
        out.data[i + 2] = d ? 80 : A.d.data[i + 2] / 4;
        out.data[i + 3] = 255;
      }
      A.x.putImageData(out, 0, 0);
      return { changed, significant, max, pixels: A.c.width * A.c.height, diff: changed ? A.c.toDataURL('image/png').split(',')[1] : null };
    }, { a: fs.readFileSync(a).toString('base64'), b: fs.readFileSync(b).toString('base64') });
    if (r.diff) fs.writeFileSync(diffPath, Buffer.from(r.diff, 'base64'));
    delete r.diff;
    return r;
  } finally { await page.close(); }
}

export { loadPlaywright, serve, ROOT, CONFIG };

async function main() {
  const currentDir = path.resolve(ROOT, opt('dir', CONFIG.dir));
  if (CONFIG.build && !flag('no-build') && !opt('dir')) execSync(CONFIG.build, { cwd: ROOT, stdio: 'inherit' });
  const { chromium } = loadPlaywright();
  const launchOptions = {
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'],
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  };
  let browser = await chromium.launch(launchOptions);
  const servers = {};
  const terminate = async () => {
    await Promise.race([browser.close().catch(() => {}), sleep(3000)]);
    await Promise.all(Object.values(servers).map(s => s.close()));
    process.exit(143);
  };
  process.once('SIGTERM', terminate);
  process.once('SIGINT', terminate);
  try {
    // Every run gets fresh servers. Both A/B servers are started together to guarantee distinct ports,
    // and both are closed when that run finishes.
    const closeServers = async () => {
      const active = Object.values(servers);
      for (const k of Object.keys(servers)) delete servers[k];
      await Promise.all(active.map(s => s.close()));
    };
    const startServers = async (scenario, label) => {
      servers.current = await serve(currentDir);
      if (baseDir) servers.base = await serve(baseDir);
      if (servers.base && new URL(servers.base.url).port === new URL(servers.current.url).port) throw new Error('A/B servers must use distinct ports');
      await verifyServer(servers[label], scenario, label);
    };
    let scenarios = CONFIG.scenarios;
    if (opt('scenario')) scenarios = scenarios.filter(s => s.name === opt('scenario'));
    if (!scenarios.length) throw new Error('No matching scenario');
    if (visualDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const captured = { base: {}, current: {} };
      for (const sc of scenarios) {
        for (const label of ['base', 'current']) {
          await startServers(sc, label);
          try {
          const s = await open(browser, servers[label], sc, true);
          try {
            const capture = async suffix => {
              await sleep(sc.visualSettle ?? CONFIG.visualSettle ?? 700);
              if (sc.visualPrepare) await sc.visualPrepare(s.page);
              await s.page.evaluate(() => { window.__bench.manual = true; window.__bench.step(2); });
              const file = path.join(outDir, sc.name + '-' + suffix + '-' + label + '.png');
              try {
                await s.page.screenshot({ path: file, animations: 'disabled', timeout: 15000 });
              } catch {
                const shot = await s.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
                fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
              }
              captured[label][sc.name + '-' + suffix] = file;
            };
            await capture('start');
            await (sc.visualDrive || sc.drive)(s.page, helpers(s.page));
            if (sc.visualSteps) await s.page.evaluate(n => { window.__bench.manual = true; window.__bench.step(n); }, sc.visualSteps);
            await s.page.evaluate(() => { window.__bench.manual = false; });
            await capture('end');
            if (s.errors.length) console.log(label, sc.name, 'errors:', [...new Set(s.errors)].slice(0, 10));
          } finally {
            try { await Promise.all(s.contentChecks); }
            finally { await s.context.close(); }
          }
          } finally { await closeServers(); }
        }
      }
      const rows = [];
      for (const view of Object.keys(captured.base)) {
        const d = await diffImages(browser, captured.base[view], captured.current[view], path.join(outDir, view + '-diff.png'));
        rows.push({ view, ...d });
      }
      console.table(rows);
      fs.writeFileSync(path.join(outDir, 'visual.json'), JSON.stringify(rows, null, 2));
      if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(rows, null, 2));
      return;
    }
    const results = [];
    for (let i = 0; i < runs; i++) {
      const order = baseDir ? (i % 2 === 0 ? ['base', 'current'] : ['current', 'base']) : ['current'];
      for (const sc of scenarios) {
        const seq = baseDir ? order : ['current'];
        for (const label of seq) {
          if (CONFIG.freshBrowser && results.length) {
            await browser.close();
            browser = await chromium.launch(launchOptions);
          }
          await startServers(sc, label);
          try { results.push(await runOne(browser, servers[label], sc, label)); }
          finally { await closeServers(); }
          if (opt('json')) {
            fs.mkdirSync(path.dirname(path.resolve(opt('json'))), { recursive: true });
            fs.writeFileSync(opt('json'), JSON.stringify({ results }, null, 2));
          }
        }
      }
    }
    const summary = aggregate(results);
    if (opt('json')) {
      fs.mkdirSync(path.dirname(path.resolve(opt('json'))), { recursive: true });
      fs.writeFileSync(opt('json'), JSON.stringify({ results, summary }, null, 2));
    }
  } finally {
    const closed = await Promise.race([browser.close().then(() => true, () => true), sleep(3000).then(() => false)]);
    if (!closed) {
      // Only terminate browser children of this benchmark process.
      const killChildren = pid => {
        let children = [];
        try { children = fs.readFileSync('/proc/' + pid + '/task/' + pid + '/children', 'utf8').trim().split(/\s+/).filter(Boolean).map(Number); } catch {}
        for (const child of children) {
          killChildren(child);
          try { if (/chrom/i.test(fs.readFileSync('/proc/' + child + '/comm', 'utf8'))) process.kill(child, 'SIGKILL'); } catch {}
        }
      };
      killChildren(process.pid);
    }
    await Promise.all(Object.values(servers).map(s => s.close()));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
}
