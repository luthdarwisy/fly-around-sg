import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Prefix our TypeScript shell chunks so they never collide with mirrored files in public/assets/
        entryFileNames: 'assets/app-[name]-[hash].js',
        chunkFileNames: 'assets/app-[name]-[hash].js',
        assetFileNames: 'assets/app-[name]-[hash][extname]',
      },
    },
  },
});
