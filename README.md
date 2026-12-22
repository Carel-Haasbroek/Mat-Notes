# Mat Notes

A BJJ study app for coaches and students: match review with drawings, comment threads
and synced camera angles on video, and system maps whose boxes are Obsidian-compatible
pages.

It replaces two earlier apps, Video Notes and BJJ Recap Tool. Version 0.1.0 does
everything Video Notes' match review does, plus synced camera angles, a whole-vault zip
backup, and an import that copies Video Notes sessions across without changing them.
Version 0.2.0 adds the map editor (JSON Canvas files in the vault's `Systems` folder,
which Obsidian opens too), an edit lock so coaches don't write over each other, and an
import from the Recap Tool. After that come the page editor, study mode with student
copies and a phone export, a graph of how pages link, review notes that link to pages,
and the Video editor: download a YouTube video, mark clips on a session (from any
camera angle), turn, mirror, crop, slow or mute them, and save them as videos.
What is in each release is in [`release-notes/`](release-notes/).

## Running from source

Needs [Node.js](https://nodejs.org/) 24 or newer.

```bash
npm install
npm run tools        # fetches the video tools into build/tools (yt-dlp, QuickJS, ffmpeg)
npm run dev          # opens the app with hot reload
```

The video tools are pinned by version and SHA-256 in `build/tools.json`, and
`npm run tools -- --check` checks the copies in `build/tools` without the network. They
are separate programs that ship beside the app; see
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) for their licences.

## Tests

```bash
npm run typecheck    # TypeScript, main + preload and window separately
npm test             # unit tests (Vitest) and the storage tests carried over from Video Notes, headless
npm run test:e2e     # builds, then drives the real app window with Playwright
npm run check        # all three
```

App tests point the app's data folder at a fresh temporary directory
(`MAT_NOTES_USER_DATA`), so they never touch real settings or notes. File dialogs are
answered from `MAT_NOTES_TEST_PICK` in a source build; a packaged app ignores it, and
`MAT_NOTES_VIDEO_NOTES_DIR` points the import at a stand-in Video Notes folder. Deleting a session sends its notes to the Recycle Bin; under test, `MAT_NOTES_TEST_TRASH` names a folder to use instead, and a packaged app ignores that too. The Video editor's tests never reach the network:
`MAT_NOTES_TEST_YTDLP` stands a script in for yt-dlp, and `MAT_NOTES_TEST_VIDEOS` names
the folder downloads go to. The clip test needs the real ffmpeg in `build/tools`, and is
skipped without it.

## Layout

| Path | What it is |
| --- | --- |
| `src/main/` | Electron main process; `ipc.ts` answers the bridge |
| `src/main/video/` | The video tools: finding them, downloading, cutting clips (from Video Notes) |
| `src/main/storage/` | Vaults, the folder store (sessions, one file per coach) and the local video server, ported from Video Notes |
| `src/preload/` | The bridge: exposes `window.matNotes`, and nothing else, to the window |
| `src/renderer/` | The window: React + TypeScript |
| `src/shared/` | Types and pure code both sides use, e.g. the bridge's API in `api.ts` |
| `tests/unit/`, `tests/e2e/` | Vitest and Playwright tests |
| `tests/legacy/` | Video Notes' storage tests, run unchanged against the TypeScript port |

Mat Notes keeps its settings in `%APPDATA%\mat-notes`, never in Video Notes' folder.
Each vault keeps its sessions in a `Sessions` folder, in Video Notes' format.

## Branches

Feature work goes on `feat/<name>` branches, which merge into `develop`. `develop` is
staging. `master` only takes a merge, and gets tagged, when a release is decided on.
Every push to `develop` runs the tests on GitHub (`.github/workflows/ci.yml`).

## Building and releasing

```bash
npm run dist         # dist/installer/Mat Notes Setup <version>.exe and dist/portable/
```

Tagging a version on `master` is what publishes it: the release workflow builds on
Windows and uploads the installer and the portable exe to a GitHub Release. If
`release-notes/<version>.md` exists, it becomes the release's description.

```bash
npm version 0.0.1                      # bumps package.json, commits, tags v0.0.1
git push origin master --follow-tags   # the tag triggers the build
```

Use `npm version` rather than tagging by hand: the workflow refuses a tag that does not
match `package.json`.

The builds aren't code-signed, so Windows shows "Windows protected your PC" on first
run: **More info → Run anyway**.
