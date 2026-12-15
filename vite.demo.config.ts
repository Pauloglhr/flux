// Build de DEMONSTRAÇÃO: um único HTML que abre com dois cliques, com dados fictícios.
// Sem login Google, sem service worker. Uso: npm run build:demo → dist-demo/flux-demo.html
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  define: { 'import.meta.env.VITE_FORCE_DEMO': JSON.stringify('1') },
  resolve: { alias: { 'virtual:pwa-register/react': fileURLToPath(new URL('./src/stubs/pwa-register.ts', import.meta.url)) } },
  build: { outDir: 'dist-demo', assetsInlineLimit: 100_000_000, cssCodeSplit: false },
});
