import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/** Web tests resolve the protocol and client packages to their SOURCE (see
 * apps/infinia's vitest config): the usage work in flight is not in the dist
 * builds yet and the dists cannot be rebuilt while the user's app runs.
 * Runtime keeps dist; drop the aliases after the dist rebuilds. */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: /^@infinia\/v2-protocol$/,
        replacement: resolve(import.meta.dirname, '../protocol/src/index.ts'),
      },
      {
        find: /^@infinia\/v2-client$/,
        replacement: resolve(import.meta.dirname, '../client/src/index.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    css: false,
  },
})
