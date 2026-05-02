import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Dev mode (`vite`) sirve el playground multipágina desde index.html +
// react-demo.html. Build (`vite build`) emite la librería como ES modules
// con dos entradas: `core` (vanilla) y `react` (wrappers opcionales).
export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
  },
  build: {
    // No vaciar dist/ porque el script `build:types` ya emitió `dist/types/`
    // antes que vite, y queremos preservarlo. Limpieza la hace `npm run build`
    // borrando dist al inicio (ver package.json).
    emptyOutDir: false,
    lib: {
      entry: {
        core: resolve(__dirname, 'src/core/index.ts'),
        react: resolve(__dirname, 'src/react/index.ts'),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        '@mediapipe/tasks-vision',
        'react',
        'react-dom',
        'react/jsx-runtime',
      ],
    },
    sourcemap: true,
  },
});
