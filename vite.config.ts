import { defineConfig } from 'vite';

export default defineConfig({
  // Agent worktrees and raw map downloads are not part of the app: don't watch them.
  server: { host: true, port: 5173, watch: { ignored: ['**/.claude/**', '**/tools/**', '**/artifacts/**'] } },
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
