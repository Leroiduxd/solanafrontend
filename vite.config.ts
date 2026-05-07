import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/ostium': {
        target: 'https://metadata-backend.ostium.io',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ostium/, '')
      },
      '/api/pyth': {
        target: 'https://benchmarks.pyth.network',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/pyth/, '')
      },
      '/api/datalake': {
        target: 'https://data-lake.ostium.io',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/datalake/, '/api')
      }
    }
  },
  define: {
    // Répare l'erreur "process is not defined"
    'process.env': {},
    // Répare l'erreur "global is not defined"
    global: 'globalThis',
  },
  resolve: {
    alias: {
      // Dit à Vite où trouver ces modules Node.js
      process: "process/browser",
      buffer: "buffer",
    },
  },
})