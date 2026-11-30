import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Настраивает React-плагин и проксирует API-запросы на Express-сервер.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
