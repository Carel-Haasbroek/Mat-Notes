import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

/*
 * Three builds, one config: the main process, the preload bridge and the window.
 * `src/shared` holds types and pure code that both sides of the bridge use, so it is
 * reachable from all three as `@shared/...`.
 */
const shared = { '@shared': resolve(__dirname, 'src/shared') };

export default defineConfig({
  main: {
    resolve: { alias: shared }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react()]
  }
});
