/// <reference types="node" />

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { archiveFileName, archiveRelativePath, folderDirectoryName, isStartAfterEnd, safeSubjectOf } from './filename.js'

/**
 * The `.eml` file-name rule (specs/mail R26, E15 and the old suite's edge 20):
 * the safe subject keeps only letters, numbers and `._-`, the whole name fits
 * a 254-byte UTF-8 budget including the `_<uid>.eml` suffix, the folder
 * directory is `folder-<first 24 hex of SHA-256(folder)>`, and a reversed
 * range is rejected before anything touches a server.
 */

const FORBIDDEN = ['\\', '/', ':', '*', '?', '"', '<', '>', '|']

describe('safeSubjectOf (R26)', () => {
  it('replaces every run of unsafe characters with one underscore (E15)', () => {
    expect(safeSubjectOf('Quarterly / report: *?<>|')).toBe('Quarterly_report')
  })

  it('keeps letters outside the ASCII range (CJK, accents)', () => {
    expect(safeSubjectOf('季度 报告 // 2026')).toBe('季度_报告_2026')
  })

  it('strips leading and trailing `._-` and falls back to `message`', () => {
    expect(safeSubjectOf('...__--subject--__...')).toBe('subject')
    expect(safeSubjectOf('///')).toBe('message')
    expect(safeSubjectOf('')).toBe('message')
    expect(safeSubjectOf(null)).toBe('message')
  })
})

describe('archiveFileName (R26, E15, edge 20)', () => {
  it('ends `_<uid>.eml` and carries none of the forbidden characters (E15)', () => {
    const name = archiveFileName('Quarterly / report: *?<>|', '42')
    expect(name).toBe('Quarterly_report_42.eml')
    for (const character of FORBIDDEN) expect(name.includes(character)).toBe(false)
    expect(name.endsWith('_42.eml')).toBe(true)
  })

  it('keeps the 254 UTF-8 byte budget with the suffix intact for a long CJK subject (edge 20)', () => {
    const name = archiveFileName('邮件主题'.repeat(120), '7')
    const encoder = new TextEncoder()
    expect(encoder.encode(name).byteLength).toBeLessThanOrEqual(254)
    expect(name.endsWith('_7.eml')).toBe(true)
    // Truncation is code-point-wise: the CJK body survives whole characters.
    expect(name.slice(0, name.length - '_7.eml'.length)).toMatch(/^(?:邮件主题)*(?:邮|邮件)?$/u)
  })

  it('uses the empty-subject fallback in the name', () => {
    expect(archiveFileName(null, '9')).toBe('message_9.eml')
  })
})

describe('folderDirectoryName (R26)', () => {
  it('is `folder-` plus the first 24 hex characters of the SHA-256 of the UTF-8 folder name', () => {
    // The folder name is text, so hashing its UTF-8 string IS the byte hash
    // R26 asks for; pinned here against node:crypto (same anchor the agent's
    // sha256 tests use).
    const expected = createHash('sha256').update('INBOX', 'utf8').digest('hex').slice(0, 24)
    expect(folderDirectoryName('INBOX')).toBe(`folder-${expected}`)
  })

  it('differs per folder and per case', () => {
    expect(folderDirectoryName('INBOX')).not.toBe(folderDirectoryName('Sent'))
    expect(folderDirectoryName('INBOX')).not.toBe(folderDirectoryName('inbox'))
    expect(folderDirectoryName(' mailbox ')).toMatch(/^folder-[0-9a-f]{24}$/)
  })
})

describe('archiveRelativePath (R26)', () => {
  it('is account / hashed folder / safe file name', () => {
    expect(archiveRelativePath(3, 'INBOX', 'Quarterly / report: *?<>|', '42')).toBe(
      `account-3/${folderDirectoryName('INBOX')}/Quarterly_report_42.eml`,
    )
  })
})

describe('isStartAfterEnd (R25)', () => {
  it('rejects only a concrete reversal', () => {
    expect(isStartAfterEnd(10, 5)).toBe(true)
    expect(isStartAfterEnd(5, 5)).toBe(false)
    expect(isStartAfterEnd(5, 10)).toBe(false)
    expect(isStartAfterEnd(undefined, 10)).toBe(false)
    expect(isStartAfterEnd(10, undefined)).toBe(false)
    expect(isStartAfterEnd(undefined, undefined)).toBe(false)
  })
})
