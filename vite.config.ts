import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: {
    target: 'es2022',
    // The Jolt wasm-compat bundle embeds its WebAssembly binary (~3 MB), so it is large by design.
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          jolt: ['jolt-physics'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['three', 'jolt-physics'],
  },
});
