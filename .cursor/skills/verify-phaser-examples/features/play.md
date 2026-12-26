# Play a ready game

Clicking a ready card opens the game in a new tab, where Phaser creates a canvas and the game runs.

## Sub-features

- `play-open`: the card link opens `games/ready/<name>/` in a new tab (`target="_blank"`).
- `play-canvas`: the game page contains a `<canvas>` created by Phaser.
- `play-assets`: no 404 for local scripts or assets.

## How to get to it (user POV)

On the gallery (All or Ready tab), click a ready game's screenshot.

## Driving it with Playwright

Preconditions: network access, because Phaser loads from cdnjs when `bower_components/` is absent.

- **Open.** Run `node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive play`. It clicks the Run card link and waits for the popup.
- **Check.** After loading, the popup has one canvas (800x600 for Run) and `window.Phaser.VERSION` is set.
- **Proof.** `play-ready-game.png` and `play.json`.

## Gotchas

- Games differ a lot; a canvas proves the game booted, not that gameplay works. Drive gameplay with keyboard or mouse for the specific game you changed.
- `bower_components/phaser` 404s are expected locally and fall back to the CDN.
