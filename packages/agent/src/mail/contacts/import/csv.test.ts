import { describe, expect, it } from 'vitest'

import { detectCsvDelimiter, parseCsvGrid } from './csv.js'

/**
 * R11 CSV parsing and digest §10.26: RFC-4180 quoting with `""` escapes,
 * quoted delimiters, the BOM stripped, blank rows skipped while keeping the
 * record numbering (header row 1, data rows from 2), CR/CRLF/LF row ends,
 * and the delimiter auto-detected from the header line with the tie order
 * comma → tab → semicolon → pipe.
 */

const BOM = '﻿'

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

describe('detectCsvDelimiter (R11)', () => {
  it('picks the candidate occurring most on the header line', () => {
    expect(detectCsvDelimiter('a,b;c\n1;2')).toBe(',')
    expect(detectCsvDelimiter('a;b;c\n1,2')).toBe(';')
    expect(detectCsvDelimiter('a\tb\tc\t\n1')).toBe('\t')
    expect(detectCsvDelimiter('a|b|c\n1')).toBe('|')
  })

  it('breaks ties comma, then tab, then semicolon, then pipe — and defaults to comma', () => {
    expect(detectCsvDelimiter('a,b;c|d')).toBe(',')
    expect(detectCsvDelimiter('a;b|c\t')).toBe('\t')
    expect(detectCsvDelimiter('a;b|c')).toBe(';')
    expect(detectCsvDelimiter('a|b')).toBe('|')
    expect(detectCsvDelimiter('no delimiters here')).toBe(',')
  })
})

describe('parseCsvGrid (R11, E10, digest §10.26)', () => {
  it('strips the BOM and parses a semicolon file with quoted cells (E10)', () => {
    const content = `${BOM}E-mail;Name;Tags;Notes\r\n"a,@x.com";Alice Chen;"Marketing|VIP";"She said ""hi"""\r\n`
    expect(parseCsvGrid(bytesOf(content))).toEqual([
      { row: 1, cells: ['E-mail', 'Name', 'Tags', 'Notes'] },
      {
        row: 2,
        cells: ['a,@x.com', 'Alice Chen', 'Marketing|VIP', 'She said "hi"'],
      },
    ])
  })

  it('numbers records from 1 (the header) and skips blank rows while consuming their numbers', () => {
    const content = 'email,name\nalice@x.com,Alice\n\n\nbob@x.com,Bob\n'
    expect(parseCsvGrid(bytesOf(content))).toEqual([
      { row: 1, cells: ['email', 'name'] },
      { row: 2, cells: ['alice@x.com', 'Alice'] },
      { row: 5, cells: ['bob@x.com', 'Bob'] },
    ])
  })

  it('handles LF and lone-CR row ends', () => {
    expect(parseCsvGrid(bytesOf('email\na@x\n'))).toEqual([
      { row: 1, cells: ['email'] },
      { row: 2, cells: ['a@x'] },
    ])
    expect(parseCsvGrid(bytesOf('email\ra@x'))).toEqual([
      { row: 1, cells: ['email'] },
      { row: 2, cells: ['a@x'] },
    ])
  })

  it('keeps a quoted line break inside one cell', () => {
    const content = 'email,notes\na@x,"line one\nline two"\nb@x,plain\n'
    expect(parseCsvGrid(bytesOf(content))).toEqual([
      { row: 1, cells: ['email', 'notes'] },
      { row: 2, cells: ['a@x', 'line one\nline two'] },
      { row: 3, cells: ['b@x', 'plain'] },
    ])
  })

  it('answers no rows for empty bytes', () => {
    expect(parseCsvGrid(new Uint8Array())).toEqual([])
  })

  it('drops a trailing terminator without a phantom row and keeps a quoted delimiter', () => {
    const content = 'email;name\n"a@x";"semi;colon"\n'
    expect(parseCsvGrid(bytesOf(content))).toEqual([
      { row: 1, cells: ['email', 'name'] },
      { row: 2, cells: ['a@x', 'semi;colon'] },
    ])
  })
})
