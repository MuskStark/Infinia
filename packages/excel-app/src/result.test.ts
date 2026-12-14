import { describe, expect, it } from 'vitest'
import type { CallToolResult } from './bridge/result.js'
import { inferTool, mapCallFailure, mapToolResult, parseErrorCode } from './bridge/result.js'

function textResult(text: string, isError?: boolean): CallToolResult {
  const result: CallToolResult = { content: [{ type: 'text', text }] }
  if (isError !== undefined) result.isError = isError
  return result
}

describe('parseErrorCode', () => {
  it('parses "<CODE>: <message>" from the first text block', () => {
    expect(parseErrorCode('PERMISSION_DENIED: tool call denied by user')).toEqual({
      code: 'PERMISSION_DENIED',
      message: 'tool call denied by user',
    })
  })

  it('keeps the rest of the message intact including colons', () => {
    expect(parseErrorCode('NOT_FOUND: no file: orders.xlsx')).toEqual({
      code: 'NOT_FOUND',
      message: 'no file: orders.xlsx',
    })
  })

  it('rejects text without a code prefix', () => {
    expect(parseErrorCode('just a message')).toBeNull()
    expect(parseErrorCode('')).toBeNull()
    expect(parseErrorCode('lower_case: nope')).toBeNull()
  })
})

describe('mapToolResult', () => {
  it('maps an error result to ok:false with the parsed code and message', () => {
    expect(mapToolResult(textResult('PERMISSION_DENIED: denied', true))).toEqual({
      ok: false,
      code: 'PERMISSION_DENIED',
      message: 'denied',
    })
  })

  it('falls back to SPLIT_FAILED when the error text is unparseable', () => {
    expect(mapToolResult(textResult('boom', true))).toEqual({
      ok: false,
      code: 'SPLIT_FAILED',
      message: 'boom',
    })
  })

  it('falls back to SPLIT_FAILED when an error result has no text block', () => {
    const result: CallToolResult = { content: [] }
    result.isError = true
    expect(mapToolResult(result)).toEqual({
      ok: false,
      code: 'SPLIT_FAILED',
      message: '',
    })
  })

  it('uses structuredContent when it is an object', () => {
    const result: CallToolResult = {
      content: [{ type: 'text', text: '{"fileCount":3}' }],
      structuredContent: { fileCount: 3, truncated: false },
    }
    expect(mapToolResult(result)).toEqual({
      ok: true,
      data: { fileCount: 3, truncated: false },
    })
  })

  it('parses the JSON text block when structuredContent is missing', () => {
    expect(mapToolResult(textResult('{"fileCount":3,"truncated":false}'))).toEqual({
      ok: true,
      data: { fileCount: 3, truncated: false },
    })
  })

  it('ignores a non-object structuredContent and non-object JSON text', () => {
    const result: CallToolResult = { content: [{ type: 'text', text: '[1,2]' }] }
    result.structuredContent = [1, 2]
    expect(mapToolResult(result)).toEqual({ ok: true, data: {} })
  })

  it('returns an empty data object when nothing is parseable', () => {
    expect(mapToolResult(textResult('plain summary'))).toEqual({ ok: true, data: {} })
  })
})

describe('mapCallFailure', () => {
  it('maps a thrown host error (denied, unsupported) to ok:false with code DENIED', () => {
    expect(mapCallFailure(new Error('tool call denied by user'))).toEqual({
      ok: false,
      code: 'DENIED',
      message: 'tool call denied by user',
    })
  })

  it('stringifies non-Error rejections', () => {
    expect(mapCallFailure('nope')).toEqual({ ok: false, code: 'DENIED', message: 'nope' })
  })

  it('keeps the route code the host forwards (`<CODE>: …`) so the wizard can name the cause', () => {
    // The bridge answers route failures as -32000 with `<CODE>: tool call failed`
    // (WORKSPACE_UNAVAILABLE on a host without any project, SESSION_NOT_FOUND, …).
    expect(mapCallFailure(new Error('WORKSPACE_UNAVAILABLE: tool call failed'))).toEqual({
      ok: false,
      code: 'WORKSPACE_UNAVAILABLE',
      message: 'WORKSPACE_UNAVAILABLE: tool call failed',
    })
  })
})

describe('inferTool', () => {
  it('infers analyze from a result that has sheets', () => {
    expect(inferTool({ ok: true, data: { sheets: [] } }, {})).toBe('analyze')
  })

  it('infers estimate, split and browse from their result shapes', () => {
    expect(inferTool({ ok: true, data: { fileCount: 1 } }, {})).toBe('estimate')
    expect(inferTool({ ok: true, data: { outputDir: 'd/', files: [] } }, {})).toBe('split')
    expect(inferTool({ ok: true, data: { entries: [] } }, {})).toBe('browse')
  })

  it('falls back to the input shape and gives up when nothing matches', () => {
    expect(inferTool({ ok: false, code: 'NOT_FOUND', message: 'x' }, { path: 'a.xlsx' })).toBe('analyze')
    expect(inferTool({ ok: false, code: 'NOT_FOUND', message: 'x' }, { kind: 'workbook' })).toBe('browse')
    expect(inferTool(null, {})).toBeNull()
    expect(inferTool({ ok: false, code: 'DENIED', message: 'x' }, { plan: {} })).toBeNull()
  })
})
