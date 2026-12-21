import { describe, expect, it } from 'vitest'
import { errorText } from './errors.js'
import { dictionary } from './i18n.js'
import { fail } from './TestSupport.js'

const zh = dictionary('zh')
const en = dictionary('en')

describe('errorText (R16 界面: the code becomes one Chinese sentence)', () => {
  it('SESSION_EXPIRED asks for a fresh PASSKEY, in both locales', () => {
    expect(errorText(zh, fail('SESSION_EXPIRED'))).toBe('登录已过期，请在浏览器重新复制 PASSKEY。')
    expect(errorText(en, fail('SESSION_EXPIRED'))).toBe('Session expired. Copy a fresh PASSKEY from the browser.')
  })

  it('LEARNING_NOT_CONFIGURED points at the config card', () => {
    expect(errorText(zh, fail('LEARNING_NOT_CONFIGURED'))).toBe(zh['errors.notConfigured'])
  })

  it('PASSKEY_MISSING_TOKEN explains the missing m0biletoken', () => {
    expect(errorText(zh, fail('PASSKEY_MISSING_TOKEN'))).toContain('m0biletoken')
  })

  it('CONFIG_INVALID and PLATFORM_REJECTED keep the developer detail after the fixed text', () => {
    expect(errorText(zh, fail('CONFIG_INVALID', 'missing urls.baseUrl'))).toBe('配置文件无效：missing urls.baseUrl')
    expect(errorText(zh, fail('PLATFORM_REJECTED', '登录失效'))).toBe('学习平台拒绝了请求：登录失效')
    expect(errorText(zh, fail('PLATFORM_HTTP_ERROR', 'HTTP 502'))).toBe('学习平台请求失败（HTTP 502）。')
  })

  it('read failures with fixed texts carry no detail', () => {
    expect(errorText(zh, fail('PLATFORM_UNREACHABLE', 'ECONNRESET'))).toBe(
      '无法连接学习平台，请检查网络后重试。',
    )
    expect(errorText(zh, fail('PLATFORM_BAD_JSON', 'unexpected token'))).toBe('学习平台返回的不是有效 JSON。')
    expect(errorText(zh, fail('PROGRESS_MISSING'))).toBe('学习平台响应缺少进度数据。')
    expect(errorText(zh, fail('DENIED'))).toBe('操作被拒绝。')
  })

  it('an unknown code falls back to the generic text with the code visible', () => {
    expect(errorText(zh, fail('SOMETHING_NEW'))).toBe('学习操作失败 (SOMETHING_NEW)')
    expect(errorText(zh, fail('SOMETHING_NEW', 'odd detail'))).toBe('学习操作失败: odd detail (SOMETHING_NEW)')
  })
})
