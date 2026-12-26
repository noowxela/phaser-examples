# phaser-examples feature map

This directory is the maintained source for verifying the gallery. Read this index, then the feature file for the journey you are driving.

## Baseline preconditions

- The repo root is served at `http://127.0.0.1:4410` by `verify.mjs launch`.
- `verify.mjs doctor` reports 122 cards (60 ready, 25 coming soon, 37 dummy).
- Network access for the Phaser CDN fallback and cdnjs Handlebars.

## Features

- [Gallery loads](./gallery.md): root redirect, card rendering, card screenshots, ready card links. Drive: `drive gallery`.
- [Section tabs and version filter](./sections.md): All / Ready / Coming soon / Dummy tabs and "Filter by Version". Drive: `drive sections`.
- [Admin mode](./admin.md): Menu toggle that unlocks coming-soon and dummy play links. Drive: `drive admin`.
- [Play a ready game](./play.md): opening a ready card in a new tab and getting a Phaser canvas. Drive: `drive play`.
