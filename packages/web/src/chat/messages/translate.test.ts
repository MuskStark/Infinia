import { describe, expect, it } from 'vitest'

import { interfaceLanguageName, translationTarget } from './translate.js'

/** Message translation's target language (specs/web R96 修订, specs/settings R43). */
describe('translation target', () => {
  it('the interface language is named in its own words; unknown codes read as English', () => {
    expect(interfaceLanguageName('zh-CN')).toBe('中文')
    expect(interfaceLanguageName('en-US')).toBe('English')
    expect(interfaceLanguageName('ja')).toBe('日本語')
    expect(interfaceLanguageName('xx')).toBe('English')
    expect(interfaceLanguageName(undefined)).toBe('English')
  })

  it('a fixed reply language wins; following the interface means the interface language', () => {
    expect(translationTarget({ replyLanguage: ' 日本語 ' }, 'zh-CN')).toBe('日本語')
    expect(translationTarget({ replyLanguage: 'follow' }, 'en-US')).toBe('English')
  })
})
