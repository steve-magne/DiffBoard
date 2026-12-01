import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The viewer is compiled into a SINGLE standalone HTML file: the CLI injects the report data into it.
export default defineConfig({
  root: 'viewer',
  plugins: [preact(), viteSingleFile()],
  // viewer/public/dev-report.json is only used by dev mode (`npm run dev`).
  build: { outDir: '../dist/viewer', emptyOutDir: true, copyPublicDir: false, chunkSizeWarningLimit: 2000 },
  server: { port: 5173 },
});
