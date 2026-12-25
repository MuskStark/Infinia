import { describe, expect, it } from 'vitest'

import en from './locales/en.js'
import zh from './locales/zh.js'

/** The text of every source file outside the locale and test folders. */
const sources = Object.entries(
  import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>,
).filter(([path]) => !/\/i18n\/|\.test\.|harness|TestSupport|World|\/test\//.test(path))

/** Keys passed literally to `t('…')`; a template key is resolved at run time and is not checked here. */
function literalKeys(): Map<string, string> {
  const used = new Map<string, string>()
  for (const [file, text] of sources) {
    for (const match of text.matchAll(/\bt\(\s*'(app\.[A-Za-z0-9_.]+[A-Za-z0-9])'/g)) used.set(match[1] ?? '', file)
  }
  return used
}

describe('translation keys used by the app', () => {
  const used = literalKeys()

  it('resolves every key in the Chinese bundle — a missing one renders as its own key name', () => {
    expect([...used].filter(([key]) => (zh as Record<string, string>)[key] === undefined)).toEqual([])
  })

  it('resolves every key in the English bundle', () => {
    expect([...used].filter(([key]) => (en as Record<string, string>)[key] === undefined)).toEqual([])
  })
})
