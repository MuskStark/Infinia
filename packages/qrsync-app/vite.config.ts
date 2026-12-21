import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { singleFile } from './build/single-file.js'

// Builds the App view into ONE self-contained HTML file (no external requests, no CSP meta —
// the host injects one per S-07 R26).
export default defineConfig({
  plugins: [react(), singleFile()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 100_000_000,
    sourcemap: false,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
})
