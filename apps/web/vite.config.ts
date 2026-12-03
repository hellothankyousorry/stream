import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: false },
  build: { target: 'es2022', sourcemap: true },
  optimizeDeps: {
    // sql.js ships a large Wasm loader that must be fetched at runtime.
    exclude: ['sql.js'],
  },
});
