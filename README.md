# Mat Notes

A BJJ study app for coaches and students: match review with drawings and comment
threads on video, and (coming) system maps whose nodes are Obsidian-compatible pages.

It replaces two earlier apps, Video Notes and BJJ Recap Tool. Work in progress: this is
the skeleton (milestone 1 of phase 1), a window with the tool launcher and nothing behind
the tiles yet.

## Running from source

Needs [Node.js](https://nodejs.org/) 24 or newer.

```bash
npm install
npm run dev          # opens the app with hot reload
```

## Tests

```bash
npm run typecheck    # TypeScript, main + preload and window separately
npm test             # unit tests (Vitest), headless
npm run test:e2e     # builds, then drives the real app window with Playwright
npm run check        # all three
```

App tests point the app's data folder at a fresh temporary directory
(`MAT_NOTES_USER_DATA`), so they never touch real settings or notes.

## Layout

| Path | What it is |
| --- | --- |
| `src/main/` | Electron main process |
| `src/preload/` | The bridge: exposes `window.matNotes`, and nothing else, to the window |
| `src/renderer/` | The window: React + TypeScript |
| `src/shared/` | Types and pure code both sides use, e.g. the bridge's API in `api.ts` |
| `tests/unit/`, `tests/e2e/` | Vitest and Playwright tests |

Mat Notes keeps its settings in `%APPDATA%\mat-notes`, never in Video Notes' folder.

## Branches

Feature work goes on `feat/<name>` branches, which merge into `develop`. `develop` is
staging. `master` only takes a merge, and gets tagged, when a release is decided on.
Every push to `develop` runs the tests on GitHub (`.github/workflows/ci.yml`).

## Building and releasing

```bash
npm run dist         # dist/installer/Mat Notes Setup <version>.exe and dist/portable/
```

Tagging a version on `master` is what publishes it: the release workflow builds on
Windows and uploads the installer and the portable exe to a GitHub Release.

```bash
npm version 0.0.1                      # bumps package.json, commits, tags v0.0.1
git push origin master --follow-tags   # the tag triggers the build
```

Use `npm version` rather than tagging by hand: the workflow refuses a tag that does not
match `package.json`.

The builds aren't code-signed, so Windows shows "Windows protected your PC" on first
run: **More info → Run anyway**.
