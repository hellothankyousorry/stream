import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 隔离原型应用的 Vite 配置。复用根仓库的 @vitejs/plugin-react，但完全独立
// 于 apps/web，不触碰生产构建。依赖安装在 prototypes/app/node_modules（gitignored）。
export default defineConfig({
  plugins: [react()],
  root: import.meta.dirname,
  server: { port: 5174, strictPort: false },
  build: { target: 'es2022', outDir: 'dist' },
});
