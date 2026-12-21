import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import type { Logger } from '@infinia/v2-protocol'

/**
 * The built HTML of a built-in App (specs/mcp R31, card 发布修复 2026-12-21).
 *
 * A built-in server's `ui://` resource is one self-contained HTML file built
 * by `packages/<name>-app`. Two locations, tried in order:
 *
 * 1. the source checkout — `packages/<name>-app/dist/index.html`, four levels
 *    above this compiled file (`apps/infinia/dist/compose/`);
 * 2. the packaged app — `dist/app-bundles/<name>.html`, staged next to the
 *    host's `dist/` by `packages/desktop/scripts/prepare-host.mjs`.
 *
 * Before this resolver the composition root only knew location 1, so every
 * packaged build served the placeholder page for the Excel wizard. A missing
 * bundle still degrades to a placeholder (the tools keep working from the
 * chat) and warns once.
 */

export type BuiltinAppName = 'excel' | 'qrsync' | 'mail' | 'learning'

const CHECKOUT_BUNDLES: Record<BuiltinAppName, string> = {
  excel: new URL('../../../../packages/excel-app/dist/index.html', import.meta.url).href,
  qrsync: new URL('../../../../packages/qrsync-app/dist/index.html', import.meta.url).href,
  mail: new URL('../../../../packages/mail-app/dist/index.html', import.meta.url).href,
  learning: new URL('../../../../packages/learning-app/dist/index.html', import.meta.url).href,
}

const PACKAGED_BUNDLES: Record<BuiltinAppName, string> = {
  excel: new URL('../app-bundles/excel.html', import.meta.url).href,
  qrsync: new URL('../app-bundles/qrsync.html', import.meta.url).href,
  mail: new URL('../app-bundles/mail.html', import.meta.url).href,
  learning: new URL('../app-bundles/learning.html', import.meta.url).href,
}

function placeholder(name: BuiltinAppName): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><title>Infinia</title></head>' +
    `<body><p>The ${name} App UI bundle is not built. Its tools still work from the chat.</p></body></html>`
  )
}

/** Reads the built bundle once; a missing build warns once and degrades. */
export function readAppBundle(name: BuiltinAppName, logger: Logger): string {
  for (const candidate of [CHECKOUT_BUNDLES[name], PACKAGED_BUNDLES[name]]) {
    try {
      return readFileSync(fileURLToPath(candidate), 'utf8')
    } catch {
      // try the next location
    }
  }
  logger.warn(
    `the ${name} App UI bundle is not built; serving a placeholder page (its tools still work from the chat)`,
  )
  return placeholder(name)
}
