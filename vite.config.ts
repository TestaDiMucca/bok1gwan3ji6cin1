import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { exhibitionCopy } from './src/web/copy/en/exhibition.ts';

export default defineConfig({
  logLevel: 'warn',
  plugins: [react(), {
    name: 'exhibition-title',
    transformIndexHtml: () => [{ tag: 'title', children: exhibitionCopy.documentTitle, injectTo: 'head' }],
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
