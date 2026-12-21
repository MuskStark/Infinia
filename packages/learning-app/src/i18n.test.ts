import { describe, expect, it } from 'vitest'
import { dictionary, format } from './i18n.js'
import { en } from './i18n/en.js'
import { zh } from './i18n/zh.js'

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

  it('the verbatim 界面 strings survive in zh', () => {
    expect(zh['app.title']).toBe('学习进度')
    expect(zh['section.config']).toBe('01 / 登录配置')
    expect(zh['section.lessons']).toBe('02 / 课程列表')
    expect(zh['progress.major']).toBe('专业课程')
    expect(zh['progress.elective']).toBe('选修课程')
    expect(zh['progress.done']).toBe('已达标')
    expect(zh['config.clear']).toBe('清除配置')
    expect(zh['config.savePasskey']).toBe('保存并刷新')
    expect(zh['config.forgetPasskey']).toBe('忘记密钥')
    expect(zh['lessons.kindMajor']).toBe('专业')
    expect(zh['lessons.passed']).toBe('已通过')
    expect(zh['lessons.failed']).toBe('未通过')
    expect(zh['detail.learned']).toBe('已学 {learned} 秒 / {total} 秒')
    expect(zh['common.back']).toBe('返回列表')
  })

  it('format substitutes named placeholders and keeps unknown ones', () => {
    expect(format(zh['progress.hours'], { total: '10.0', goal: '45.0' })).toBe('10.0 / 45.0 学时')
    expect(format(en['progress.remain'], { n: '35.0' })).toBe('35.0 remaining')
    expect(format('{missing} kept', {})).toBe('{missing} kept')
  })

  it('dictionary picks the locale, defaulting to zh', () => {
    expect(dictionary('en')['app.title']).toBe('Learning Progress')
    expect(dictionary('zh')['app.title']).toBe('学习进度')
  })
})
