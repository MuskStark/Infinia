import { join } from 'node:path'

import {
  createFileKeySecretBox,
  createLearningBuiltinDefinition,
  createNodeLearningPort,
  LEARNING_SERVER_ID,
  learningReachesOutside,
} from '@infinia/v2-adapters'

import type { BuiltinContext, BuiltinEntry } from './types.js'

/**
 * The built-in `learning` server (specs/happylearning 接口, S-29): the
 * read-only Learning Progress viewer. It carries the node learning port
 * (fetch with manual redirects and the platform charset decoding), the
 * AES-256-GCM key-file secret box under `<dataDir>/learning/credential.key`
 * — the PASSKEY is only ever stored sealed (R7) — and the built Learning
 * Progress App HTML as `ui://learning/app`.
 */

/** The built-in `learning` server (specs/happylearning, S-29). */
export function learningBuiltin(context: BuiltinContext): BuiltinEntry {
  return {
    id: LEARNING_SERVER_ID,
    name: 'Learning Progress',
    reachesOutside: learningReachesOutside,
    definition: createLearningBuiltinDefinition({
      learning: createNodeLearningPort(),
      secrets: createFileKeySecretBox(join(context.dataDir ?? process.cwd(), 'learning', 'credential.key')),
      store: context.store,
      clock: context.clock,
      logger: context.logger,
      uiHtml: context.uiHtmlOverride ?? context.appBundle('learning'),
      appVersion: context.version,
    }),
  }
}
