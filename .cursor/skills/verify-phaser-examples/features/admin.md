# Admin mode

Coming soon and dummy cards are not clickable by default. Turning on Admin mode in the Menu makes their play links work so WIP demos can be reviewed locally.

## Sub-features

- `admin-locked`: without admin mode, a coming-soon card's play link is hidden.
- `admin-toggle`: Menu, then "Admin mode (play WIP / dummy)" adds `admin-mode` to `body` and changes the menu label to "Menu · Admin".
- `admin-links`: the coming-soon play link becomes visible and points at `games/coming-soon/<name>`.
- `admin-persist`: the preference is saved as `localStorage["phaser-examples-admin-mode"] = "on"`; `?admin=1` also enables it.

## How to get to it (user POV)

Click `Menu ▾` at the top right, then the "Admin mode (play WIP / dummy)" switch. Or open `games/index.html?admin=1`.

## Driving it with Playwright

Preconditions: fresh context, admin mode off.

- **Locked.** Run `node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive admin`. On the Coming soon tab the first card's `a.admin-play-link` is not visible.
- **Enable.** It opens `#page-menu-btn` and clicks the admin toggle slider. `body` has `admin-mode`, the link is visible, the label reads "Menu · Admin".
- **Proof.** `admin-off.png`, `admin-on.png`, `admin.json`.

## Gotchas

- The checkbox `#admin-mode-toggle` is visually hidden; clicking it directly times out. Click the slider in its label.
