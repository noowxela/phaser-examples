# Gallery loads

Opening the site lands on the gallery, which shows every catalogued game as a card with its screenshot, and ready cards link to the playable game.

## Sub-features

- `gallery-redirect`: `/` redirects to `games/index.html`.
- `gallery-cards`: heading "Phaser Examples, N games" and one card per `games.js` entry.
- `gallery-screenshots`: every card background image loads (HTTP 200).
- `gallery-links`: ready cards link to `games/ready/<name>`.

## How to get to it (user POV)

Open the site root (locally `http://127.0.0.1:4410/`, on GitHub Pages `https://noowxela.github.io/phaser-examples/`).

## Driving it with Playwright

Preconditions: server launched, fresh browser context.

- **Open root.** Run `node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive gallery`. The URL ends in `/games/index.html`.
- **Count cards.** The same drive reads `#ngames`, the visible `.game-wrap` cards and the tab counts. They agree (122 / 60 / 25 / 37).
- **Check screenshots.** It collects each `.screenshot` background URL and fetches it. `broken` is empty.
- **Proof.** `gallery-all.png` and `gallery.json` in the evidence folder.

## Gotchas

- Serving `games/` instead of the repo root breaks screenshot and plugin paths.
- A missing screenshot shows as an empty card background, not a broken-image icon, so check the HTTP status.
