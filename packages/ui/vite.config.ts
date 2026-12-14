import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const shim = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Demo playground for the UI package (excluded from the package tsconfig;
// see tsconfig.json exclude). Typechecked by vite itself at dev/build time.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  resolve: {
    alias: {
      // A dependency of the vendored component library calls createRequire() at load time.
      'node:module': shim('./src/demo/node-module-shim.ts'),
    },
  },
  build: {
    outDir: 'dist-demo',
  },
})
