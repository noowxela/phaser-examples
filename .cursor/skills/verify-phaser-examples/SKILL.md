---
name: verify-phaser-examples
description: Verify the phaser-examples static gallery of Phaser 2 games (gallery cards, section tabs, version filter, admin mode, playing a ready game) in headless Chrome. Use after changing games/index.html, games/games.js, screenshots, or a game folder.
---

# Verify phaser-examples

phaser-examples is a static gallery. `/` redirects to `games/index.html`, which renders 122 game cards from `games/games.js` with section tabs (All, Ready, Coming soon, Dummy), a "Filter by Version" select, and a Menu with "Admin mode (play WIP / dummy)". Ready cards link to `games/ready/<name>/`; coming-soon and dummy cards only link when admin mode is on.

All commands run from the repo root. Helper: `node .cursor/skills/verify-phaser-examples/scripts/verify.mjs <launch|doctor|drive <feature>|cleanup>`.

Needs: python3, Node 24, Google Chrome, Playwright (`PLAYWRIGHT=/workspace/verify-tools/node_modules/playwright/index.mjs`). No npm install is needed. Phaser itself loads from the CDN fallback because `bower_components/` is not in the repo, so playing a game needs network access.

## Launch

```bash
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs launch
```

Serves the repo root with `python3 -m http.server` on `127.0.0.1:4410` (override with `PORT`). Always serve the repo root, not `games/`, so `../../plugins/` and `/screenshots/` resolve. Pid and log are in `/tmp/verify-phaser-examples-run/`.

## Doctor

```bash
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs doctor
```

Checks `GET /` and `GET /games/index.html` are 200, that `/` redirects to the gallery, and that cards render; prints the heading count and tab counts and saves `doctor-gallery.png`.

## Drive

```bash
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive gallery
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive sections
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive admin
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive play
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive checks
```

`checks` runs `node scripts/check-gallery.mjs` (catalog folders, screenshots, local references, hardcoded hosts). See `features/README.md`.

## Evidence

`/tmp/verify-phaser-examples-evidence/`: screenshots (`doctor-gallery.png`, `gallery-all.png`, `sections-*.png`, `admin-off.png`, `admin-on.png`, `play-ready-game.png`) and `<feature>.json` with observed counts, links and errors.

## Cleanup

```bash
node .cursor/skills/verify-phaser-examples/scripts/verify.mjs cleanup
```

Stops only the server recorded in `server.pid`, deletes `/tmp/verify-phaser-examples-run`, and reports whether port 4410 is free and which evidence files remain.

## Helpers

- `scripts/verify.mjs`: the commands above.

## Notes

- The browser asks for `/favicon.ico`, which the repo does not have; that single 404 shows in the console and is ignored by the helper.
- Screenshots on cards are CSS background images, so the gallery drive collects `background-image` URLs and fetches each one.
- The admin-mode checkbox is visually hidden; click the `.toggle-slider` inside its label.
- Each drive uses a fresh browser context, so `localStorage` (admin mode, selected tab) starts empty.
