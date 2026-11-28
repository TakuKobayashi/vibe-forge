import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      // Preserve the browser-facing host and port for WebAuthn.
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
  environments: { client: { build: { outDir: 'dist/assets' } } },
  plugins: [
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, failOnError: true },
    }),
    react(),
  ],
})
