import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

/**
 * Server tests resolve the agent and protocol workspace packages to their
 * SOURCE (apps/infinia's documented pattern): the budget gate, the message
 * entries and the usage work in flight are not in the dist builds yet and the
 * packages must not be rebuilt while the user's app is running. Runtime keeps
 * dist; drop the aliases once the agent and protocol dists are rebuilt.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@infinia\/v2-agent$/,
        replacement: resolve(import.meta.dirname, '../agent/src/index.ts'),
      },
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
