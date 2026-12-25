// E179b, the other half (specs/web R86, 2026-12-23): with nothing saved (or
// zh saved) the boot keeps only the default bundle in memory — the lazy en
// bundle is not loaded for a user who never chose it. Own file: the i18n
// bootstrap is initialised once per module instance.
import i18next from 'i18next'
import { expect, it } from 'vitest'
import { initI18n, LANGUAGE_STORAGE_KEY } from './index.js'

it('keeps only zh in memory when nothing was saved', async () => {
  localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  await initI18n()
  expect(i18next.language).toBe('zh')
  expect(i18next.hasResourceBundle('en', 'translation')).toBe(false)
})
