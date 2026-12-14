import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Static-site build (specs/website): `vite build` emits dist/ that
// `infinia cloud serve --web <dir>` serves from the root path with an SPA
// fallback for every extension-less route. Same node:module shim as
// packages/web — the vendored component library calls createRequire() at
// load time for one CJS interop fallback.
const shim = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/',
  build: {
    sourcemap: false,
  },
  resolve: {
    alias: {
      'node:module': shim('./src/node-module-shim.ts'),
    },
  },
})
