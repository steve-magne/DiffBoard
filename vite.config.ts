import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Le viewer est compilé en UN seul fichier HTML autonome : la CLI y injecte les données du rapport.
export default defineConfig({
  root: 'viewer',
  plugins: [preact(), viteSingleFile()],
  // viewer/public/dev-report.json sert uniquement au mode dev (`npm run dev`).
  build: { outDir: '../dist/viewer', emptyOutDir: true, copyPublicDir: false, chunkSizeWarningLimit: 2000 },
  server: { port: 5173 },
});
