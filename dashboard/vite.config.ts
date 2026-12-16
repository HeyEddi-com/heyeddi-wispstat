import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: '../dist/assets',
    emptyOutDir: false,
    // The CSP allows fonts from this origin only, so no font may be inlined as a data: URL.
    assetsInlineLimit: 0,
  },
});
