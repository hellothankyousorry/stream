import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: false },
  build: { target: 'es2022', sourcemap: true },
  resolve: {
    // One React, always. A second copy (a dependency's own React) makes every
    // hook call fail at runtime with "invalid hook call", which is exactly the
    // bug a single `npm install` of a large UI dependency reintroduced once.
    dedupe: ['react', 'react-dom'],
    alias: [
      {
        // `sql.js` exposes an ESM browser build that has no default export, while
        // the driver does `import initSqlJs from 'sql.js'`. Pointing the bare
        // specifier at the CommonJS build lets Vite's interop provide the default
        // again; the `.wasm` file is still resolved through the `?url` import in
        // `src/lib/db.ts`. The regex is anchored so it does not also rewrite
        // `sql.js/dist/sql-wasm.wasm?url`.
        find: /^sql\.js$/,
        replacement: 'sql.js/dist/sql-wasm.js',
      },
    ],
  },
});
