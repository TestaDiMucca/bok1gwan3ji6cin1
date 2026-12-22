import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { siteTitle } from './src/shared/models/site-title.ts';

export default defineConfig({
  logLevel: 'warn',
  plugins: [
    react(),
    {
      name: 'site-title',
      transformIndexHtml: (_html, { originalUrl }) => [
        {
          tag: 'title',
          injectTo: 'head',
          children:
            originalUrl?.split('?')[0] === '/exhibition' ? `${siteTitle} · Exhibition` : siteTitle,
        },
      ],
    },
  ],
  resolve: {
    conditions: ['source', ...defaultClientConditions],
    // Nested menus and dialogs must share the same dismissal-layer context.
    dedupe: ['@radix-ui/react-dismissable-layer'],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.PORT ?? '3000'}`,
        headers: { 'x-baseball-proxy': 'vite' },
      },
    },
  },
  build: { outDir: 'dist/web' },
});
