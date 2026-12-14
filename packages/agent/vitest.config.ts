import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

/**
 * Agent tests resolve `@infinia/v2-protocol` to its SOURCE (the same pattern
 * apps/infinia's vitest config documents): the protocol work in flight
 * (`run.usage`, the usage summary fields) is not in the dist build yet and
 * the packages must not be rebuilt while the user's app is running. Runtime
 * keeps using dist; only vitest resolves the module to src. Drop the alias
 * once the protocol dist is rebuilt.
 */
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
