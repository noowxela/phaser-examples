# Section tabs and version filter

The tabs All, Ready, Coming soon and Dummy narrow the gallery to one section, and "Filter by Version" narrows it to one Phaser version.

## Sub-features

- `sections-tabs`: each tab shows only cards with that `data-section`.
- `sections-remember`: the chosen tab is stored in `localStorage` (`phaser-examples-section-tab`).
- `sections-version`: choosing a version leaves only cards with that `data-phaser-version`.

## How to get to it (user POV)

On the gallery, click a tab under the heading, or pick a version in "Filter by Version:".

## Driving it with Playwright

Preconditions: gallery open on the All tab.

- **Ready.** Run `node .cursor/skills/verify-phaser-examples/scripts/verify.mjs drive sections`. It clicks `#section-tab-ready`; 60 visible cards, all `ready`.
- **Coming soon / Dummy.** Same for `#section-tab-coming-soon` (25) and `#section-tab-dummy` (37).
- **Version.** Back on All, it picks the first version option and checks every visible card has that version.
- **Proof.** `sections-ready.png`, `sections-coming-soon.png`, `sections-dummy.png`, `sections.json`.

## Gotchas

- Hidden cards stay in the DOM; count only visible ones.
- Tab counts include parentheses, e.g. `(60)`.
