// 卡「QRSync App + host」: the built-in servers the UI renames. The「＋」
// menu, the tools page rail and the card header must agree, so both localized
// names ride `serverDisplayName` (the excel case is pinned by the launcher and
// ToolsPage tests; this file pins the rule itself, now with qrsync).
import { describe, expect, it } from 'vitest'

import { serverDisplayName, type BuiltinServerNames } from './serverName.js'

const NAMES: BuiltinServerNames = { excel: 'Excel 拆分', qrsync: '离线传输', email: '邮件中心', learning: '学习进度' }

describe('serverDisplayName', () => {
  it('renames the built-in excel server to the localized wizard name', () => {
    expect(serverDisplayName({ id: 'excel', transport: 'builtin', name: 'excel' }, NAMES)).toBe('Excel 拆分')
  })

  it('renames the built-in email server to the localized Email Center name (specs/mail 接口)', () => {
    expect(serverDisplayName({ id: 'email', transport: 'builtin', name: 'Email Center' }, NAMES)).toBe('邮件中心')
  })

  it('renames the built-in qrsync server to the localized Offline Transfer name (specs/qrsync 接口)', () => {
    expect(serverDisplayName({ id: 'qrsync', transport: 'builtin', name: 'qrsync' }, NAMES)).toBe('离线传输')
  })

  it('renames the built-in learning server to the localized Learning Progress name (specs/happylearning 接口)', () => {
    expect(serverDisplayName({ id: 'learning', transport: 'builtin', name: 'Learning Progress' }, NAMES)).toBe('学习进度')
  })

  it('keeps its own name for any other builtin or a user server', () => {
    expect(serverDisplayName({ id: 'm1', transport: 'builtin', name: 'm1' }, NAMES)).toBe('m1')
    expect(serverDisplayName({ id: 'excel', transport: 'stdio', name: 'excel' }, NAMES)).toBe('excel')
    expect(serverDisplayName({ id: 'qrsync', transport: 'http', name: 'my-transfer' }, NAMES)).toBe('my-transfer')
  })
})
