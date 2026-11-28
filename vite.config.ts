import { connect, createServer } from 'node:net';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

function retainLocalWorkerUrl(): Plugin {
  return {
    name: 'vibeforge-local-worker-url',
    apply: 'serve',
    configureServer({ httpServer }) {
      if (!httpServer) return;
      httpServer.once('listening', () => {
        const address = httpServer.address();
        if (!address || typeof address === 'string') return;
        // Forward both HTTP and Vite's HMR WebSocket without changing the browser origin.
        const listener = createServer((client) => {
          const vite = connect(address.port, address.address);
          client.on('error', () => vite.destroy());
          vite.on('error', () => client.destroy());
          client.on('close', () => vite.destroy());
          vite.on('close', () => client.destroy());
          client.pipe(vite).pipe(client);
        });
        listener.listen(8787, '127.0.0.1');
        httpServer.once('close', () => listener.close());
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      // Preserve the browser-facing host and port for WebAuthn.
      '/api': {
        target: `http://127.0.0.1:${mode === 'local-development' ? 8788 : 8787}`,
        changeOrigin: false,
      },
    },
  },
  environments: { client: { build: { outDir: 'dist/assets' } } },
  plugins: [
    mode === 'local-development' && retainLocalWorkerUrl(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, failOnError: true },
    }),
    react(),
  ],
}));
