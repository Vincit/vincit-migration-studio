import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { bridgeControl } from './bridge-plugin.mjs';

export default defineConfig({
  plugins: [react(), bridgeControl()],
  build: { chunkSizeWarningLimit: 2000 },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
