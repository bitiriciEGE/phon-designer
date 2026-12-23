import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// index.html carries the dev CSP (HMR needs inline scripts and the dev server origin).
// Packaged builds get a strict one instead.
const PROD_CSP =
  "default-src 'self'; img-src 'self' data: blob: http://127.0.0.1:8765; media-src 'self' blob: mediastream:; connect-src 'self' http://127.0.0.1:8765 ws://127.0.0.1:8765; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self';";

const strictCsp: Plugin = {
  name: 'strict-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const out = html.replace(/content="default-src[^"]*"/, `content="${PROD_CSP}"`);
    if (!out.includes(PROD_CSP)) throw new Error('CSP meta tag not found in index.html');
    return out;
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), strictCsp],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8765',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
