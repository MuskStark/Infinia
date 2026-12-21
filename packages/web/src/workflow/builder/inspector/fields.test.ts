// Card E3 tests (written first from the card's examples): field descriptors.
import { describe, expect, it } from 'vitest'

import type { CatalogTool } from '../contracts.js'
import { fieldsOfNode, inputFieldOf, outputFieldsOf, titleCase } from './fields.js'
import { CATALOG } from './harness.js'

describe('titleCase', () => {
  it('humanises snake_case and camelCase parameter names', () => {
    expect(titleCase('file_path')).toBe('File path')
    expect(titleCase('maxRetryCount')).toBe('Max retry count')
    expect(titleCase('')).toBe('')
  })
})

describe('inputFieldOf', () => {
  it('maps a schema property: type, description, enum options and bounds', () => {
    const field = inputFieldOf('count', { type: 'number', description: 'How many', minimum: 1, maximum: 9 }, true)
    expect(field).toEqual({
      name: 'count',
      title: 'Count',
      description: 'How many',
      required: true,
      type: 'number',
      advanced: false,
      min: 1,
      max: 9,
    })
  })

  it('an enum property becomes a choice field with value/label pairs', () => {
    const field = inputFieldOf('mode', { type: 'string', enum: ['fast', 'slow'] }, false)
    expect(field.type).toBe('choice')
    expect(field.enum).toEqual([
      { value: 'fast', label: 'fast' },
      { value: 'slow', label: 'slow' },
    ])
  })

  it('an unknown shape falls back to any', () => {
    expect(inputFieldOf('thing', {}, false).type).toBe('any')
  })
})

describe('fieldsOfNode', () => {
  it('a tool node lists its schema inputs in declaration order, required first kept in place', () => {
    const fields = fieldsOfNode({ id: 'n', type: 'tool', tool: 'read-report', params: {} }, CATALOG)
    expect(fields.map((field) => field.name)).toEqual(['path', 'count', 'mode', 'retry', 'meta', 'tags'])
    expect(fields[0]?.required).toBe(true)
    expect(fields[1]?.required).toBe(false)
  })

  it('a tool without a catalog schema has no fields; start and note none either', () => {
    expect(fieldsOfNode({ id: 'n', type: 'tool', tool: 'write-file', params: {} }, CATALOG)).toEqual([])
    expect(fieldsOfNode({ id: 's', type: 'start', inputs: [] }, CATALOG)).toEqual([])
    expect(fieldsOfNode({ id: 'n', type: 'note', text: '' }, CATALOG)).toEqual([])
  })

  it('an AI generation node: prompt required, the three advanced inputs after it', () => {
    const fields = fieldsOfNode({ id: 'g', type: 'llm', prompt: '' }, CATALOG)
    expect(fields.map((field) => field.name)).toEqual(['prompt', 'system', 'temperature', 'responseSchema'])
    expect(fields[0]?.required).toBe(true)
    expect(fields[0]?.advanced).toBe(false)
    expect(fields.slice(1).every((field) => field.advanced)).toBe(true)
    expect(fields[2]?.min).toBe(0)
    expect(fields[2]?.max).toBe(2)
  })

  it('a condition node: left required and right, both template-capable', () => {
    const fields = fieldsOfNode({ id: 'c', type: 'condition', expr: { left: '', op: 'eq' } }, CATALOG)
    expect(fields.map((field) => field.name)).toEqual(['left', 'right'])
    expect(fields[0]?.required).toBe(true)
  })
})

describe('outputFieldsOf', () => {
  it('an AI generation node declares text, and data only with a response schema', () => {
    expect(outputFieldsOf({ id: 'g', type: 'llm', prompt: '' }, CATALOG).map((field) => field.name)).toEqual(['text'])
    expect(outputFieldsOf({ id: 'g', type: 'llm', prompt: '', responseSchema: { type: 'object' } }, CATALOG).map((field) => field.name)).toEqual([
      'text',
      'data',
    ])
  })

  it('a tool with a catalog output schema declares its fields; without one, nothing', () => {
    // The contracts' CatalogTool has no outputSchema slot yet — this is the
    // shape the catalog gains when it does; outputFieldsOf reads it defensively.
    const withSchema: CatalogTool & { outputSchema?: Record<string, unknown> } = {
      name: 'read-report',
      description: 'Read a report file and return its summary.',
      category: 'files',
      schema: { type: 'object', properties: { path: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { summary: { type: 'string' } } },
    }
    const catalog = [withSchema]
    expect(outputFieldsOf({ id: 'n', type: 'tool', tool: 'read-report', params: {} }, catalog).map((field) => field.name)).toEqual(['summary'])
    expect(outputFieldsOf({ id: 'n', type: 'tool', tool: 'read-report', params: {} }, CATALOG)).toEqual([])
  })
})
