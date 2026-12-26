#!/usr/bin/env node
// Repo check for phaser-examples. Fails when:
//  1. a games/games.js entry's "name" has no games/<name>/index.html (broken Play link);
//  2. a games.js screenshot does not exist under screenshots/ (bare names resolve to screenshots/<section>/);
//  3. a game index.html references a local script/stylesheet/image that does not exist
//     (bower_components/ is gitignored and has a CDN fallback, so it is skipped);
//  4. games/index.html decides URLs from a hardcoded host such as "localhost:3000"
//     (history: "fixing localhost origin", screenshot host fixes).
// Usage: node scripts/check-gallery.mjs
import fs from 'node:fs';
import path from 'node:path';

const errors = [];
const catalog = fs.readFileSync('games/games.js', 'utf8');
const blocks = catalog.split(/\n\s*\{\s*\n/).slice(1);
let entries = 0;
for (const b of blocks) {
  const name = (b.match(/\bname:\s*'([^']+)'/) || [])[1];
  if (!name) continue;
  entries++;
  if (!fs.existsSync(path.join('games', name, 'index.html'))) {
    errors.push(`games/games.js: "${name}" has no games/${name}/index.html`);
  }
  const section = name.includes('/') ? name.split('/')[0] : 'ready';
  const shots = b.match(/screenshots:\s*\[([^\]]*)\]/);
  if (!shots) continue;
  for (const m of shots[1].matchAll(/'([^']+)'/g)) {
    const rel = m[1].includes('/') ? m[1] : `${section}/${m[1]}`;
    if (!fs.existsSync(path.join('screenshots', rel))) {
      errors.push(`games/games.js: "${name}" screenshot screenshots/${rel} is missing`);
    }
  }
}

const html = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.html')) html.push(p);
  }
})('games');
for (const f of html) {
  const src = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of src.matchAll(/(?:src|href)\s*=\s*["']([^"'#?]+)["']/g)) {
    const u = m[1];
    if (/^(https?:)?\/\//.test(u) || /^(data:|mailto:|javascript:)/.test(u) || u.includes('{{') || u.includes('bower_components/')) continue;
    const target = u.startsWith('/') ? path.join('.', u) : path.join(path.dirname(f), u);
    if (!fs.existsSync(target)) errors.push(`${f}: references "${u}", which does not exist`);
  }
}

const gallery = fs.readFileSync('games/index.html', 'utf8');
gallery.split('\n').forEach((line, i) => {
  if (/localhost:\d+|127\.0\.0\.1:\d+/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
    errors.push(`games/index.html:${i + 1}: hardcoded host "${line.trim()}"; build URLs from window.location.origin + getRepoBasePath()`);
  }
});

if (errors.length) {
  console.error(`check-gallery: ${errors.length} problem(s)`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`check-gallery OK: ${entries} catalog entries, ${html.length} HTML files`);
