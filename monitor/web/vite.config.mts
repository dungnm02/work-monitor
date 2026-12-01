import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vite root is app/ so the old board's monitor/web/index.html stays where server.js reads it.
export default defineConfig({
  root: 'app',
  base: '/next/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['../vitest.setup.ts'],
  },
});
