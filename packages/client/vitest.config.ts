import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

/** Client tests resolve the protocol package to its SOURCE (see apps/infinia's
 * vitest config): the usage summary fields in flight are not in the dist yet
 * and the dist cannot be rebuilt while the user's app runs. Drop the alias
 * after the protocol dist rebuild. */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@infinia\/v2-protocol$/,
        replacement: resolve(import.meta.dirname, '../protocol/src/index.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
})
