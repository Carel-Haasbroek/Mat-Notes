import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

/*
 * Three builds, one config: the main process, the preload bridge and the window.
 * `src/shared` holds types and pure code that both sides of the bridge use, so it is
 * reachable from all three as `@shared/...`.
 */
const shared = { '@shared': resolve(__dirname, 'src/shared') };

/*
 * A built window is served by the app's own media server, so 'self' already covers the
 * pictures it serves. Only the dev server's window is elsewhere, and needs the local
 * server named; the shipped page never allows other local ports.
 */
const devPictures = {
  name: 'dev-pictures',
  apply: 'serve' as const,
  transformIndexHtml: (html: string) => html.replace("img-src 'self' data: https://i.ytimg.com;", "img-src 'self' data: https://i.ytimg.com http://127.0.0.1:*;")
};

export default defineConfig({
  main: {
    resolve: { alias: shared }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react(), devPictures]
  }
});
