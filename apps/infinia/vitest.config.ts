import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

/**
 * The app's tests run against the SOURCE of the packages this review touched,
 * not their `dist` builds: a dist can lag a fresh fix (e.g. the cloud account
 * service's `autoVerifyWithoutMail`, the server's `hostTokenInHtml`), and the
 * app must not be rebuilt while it is running. Runtime keeps using dist; only
 * vitest resolves these modules to src.
 *
 * 〔2026-12-13 · 预算/用量卡〕`@infinia/v2-agent` and `@infinia/v2-protocol`
 * joined the list: the budget gate, the usage fold and the `run.usage` event
 * live in those sources and the dists cannot be rebuilt while the user's app
 * is running. Drop the aliases once the agent and protocol dists are rebuilt.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@infinia\/v2-cloud$/,
        replacement: resolve(import.meta.dirname, '../../packages/cloud/src/index.ts'),
      },
      {
        find: /^@infinia\/v2-server$/,
        replacement: resolve(import.meta.dirname, '../../packages/server/src/index.ts'),
      },
      {
        find: /^@infinia\/v2-agent$/,
        replacement: resolve(import.meta.dirname, '../../packages/agent/src/index.ts'),
      },
      {
        find: /^@infinia\/v2-protocol$/,
        replacement: resolve(import.meta.dirname, '../../packages/protocol/src/index.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
})
