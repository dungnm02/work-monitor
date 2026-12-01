import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vite root is app/: the build lands in dist/ with index.html at its top and assets under assets/.
export default defineConfig({
  root: 'app',
  base: '/',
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
