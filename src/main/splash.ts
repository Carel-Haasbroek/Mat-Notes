import { BrowserWindow } from 'electron';

/*
 * A small "starting up" window, shown the moment Electron is ready and closed once the
 * main window has drawn itself. It covers the gap between double-clicking and seeing
 * the app (the portable's own unpacking has build/splash.bmp for that part).
 *
 * The page is inline and inert: no preload, no scripts, sandboxed.
 */
const PAGE = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Mat Notes</title>
<style>
  html, body { margin: 0; height: 100%; background: #171326; overflow: hidden;
    font-family: 'Segoe UI', system-ui, sans-serif; -webkit-user-select: none; cursor: default; }
  body { display: flex; align-items: center; justify-content: center; }
  .card { width: calc(100% - 2px); height: calc(100% - 2px); border: 1px solid #40376a; background: #1f1a35;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; }
  h1 { margin: 0; font-size: 30px; letter-spacing: 0.06em; font-weight: 700; }
  .mat { color: #e8689f; } .notes { color: #6fcfc8; }
  p { margin: 0; color: #a9a1c8; font-size: 13px; }
  .bar { width: 140px; height: 3px; border-radius: 2px; background: #2a2445; overflow: hidden; }
  .bar i { display: block; width: 40%; height: 100%; background: #e8689f; border-radius: 2px;
    animation: slide 1.1s ease-in-out infinite alternate; }
  @keyframes slide { from { transform: translateX(-10%); } to { transform: translateX(160%); } }
  @media (prefers-reduced-motion: reduce) { .bar i { animation: none; width: 100%; } }
</style></head>
<body><div class="card">
  <h1><span class="mat">MAT</span> <span class="notes">NOTES</span></h1>
  <p>Starting up…</p>
  <div class="bar"><i></i></div>
</div></body></html>`;

export function showSplash(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 420,
    height: 240,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    title: 'Mat Notes',
    backgroundColor: '#171326',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
  });
  splash.once('ready-to-show', () => {
    if (!splash.isDestroyed()) splash.show();
  });
  void splash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE));
  return splash;
}
