import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { exhibitionCopy } from './src/web/copy/en/exhibition.ts';

export default defineConfig({
  logLevel: 'warn',
  plugins: [react(), {
    name: 'site-title',
    transformIndexHtml: (_html, { originalUrl }) => [{
      tag: 'title', injectTo: 'head',
      children: originalUrl?.split('?')[0] === '/exhibition' ? exhibitionCopy.documentTitle : exhibitionCopy.brand,
    }],
  }],
  resolve: { conditions: ['source', ...defaultClientConditions] },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? '3000'}` },
  },
  build: { outDir: 'dist/web' },
});
