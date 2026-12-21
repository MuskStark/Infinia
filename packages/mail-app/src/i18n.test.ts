import { describe, expect, it } from 'vitest'
import { en } from './i18n/en.js'
import { zh } from './i18n/zh.js'
import { actionable, confLabel, dictionary, format, modeLabel } from './i18n.js'

describe('i18n dictionaries', () => {
  it('zh and en have exactly the same keys', () => {
    const zhKeys = Object.keys(zh).sort()
    const enKeys = Object.keys(en).sort()
    expect(zhKeys).toEqual(enKeys)
  })

  it('every value is non-empty in both dictionaries', () => {
    for (const dict of [zh, en]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim().length, `key ${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('the verbatim §9.4 strings survive in both locales', () => {
    expect(zh['app.title']).toBe('邮件中心')
    expect(zh['compose.wordNormalized']).toBe('已安全清理并保留 Word 格式。')
    expect(en['compose.wordNormalized']).toBe('Word formatting was cleaned and preserved safely.')
    expect(zh['errors.actionFailed']).toBe('{action}失败：{detail}')
    // The dead FILENAME mode key is dropped (spec「与来源实现的差异」).
    expect(Object.hasOwn(zh, 'conf.mode_FILENAME')).toBe(false)
    expect(Object.hasOwn(en, 'conf.mode_FILENAME')).toBe(false)
  })

  it('format substitutes named placeholders and keeps unknown ones', () => {
    expect(format(zh['compose.sendResult'], { sent: 2, failed: 1 })).toBe('已发送 2，失败 1')
    expect(format(en['batch.review'], { count: 3 })).toBe('Generate and review 3 messages')
    expect(format('{missing} kept', {})).toBe('{missing} kept')
  })

  it('actionable prefers message detail and never stringifies unknown objects', () => {
    expect(actionable(zh, { ok: false, code: 'TAG_EXISTS', message: '标签名称已存在：VIP' }, '保存标签')).toBe(
      '保存标签失败：标签名称已存在：VIP',
    )
    const noDetail = actionable(zh, { ok: false, code: 'DENIED', message: '' }, '发送邮件')
    expect(noDetail).toBe(`${zh['errors.unknown']} (DENIED)`)
  })

  it('confLabel and modeLabel resolve through conf.* keys and fall back to the raw value', () => {
    expect(confLabel(zh, 'to')).toBe('收件人')
    expect(confLabel(zh, 'unknown_label')).toBe('unknown_label')
    expect(modeLabel(zh, 'ATTACHMENT_TAGS')).toBe('按附件标签')
    expect(modeLabel(zh, 'SINGLE')).toBe('单封')
    expect(modeLabel(en, 'OTHER')).toBe('OTHER')
  })

  it('dictionary picks the locale, defaulting to zh', () => {
    expect(dictionary('en')['app.title']).toBe('Email Center')
    expect(dictionary('zh')['app.title']).toBe('邮件中心')
  })
})
