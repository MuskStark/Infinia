import { describe, expect, it } from 'vitest'

import { collectRefs, parseTemplateString, renderTemplate } from './template.js'

// S-10 §参数模板语法. The six mandated situations (whole-string object,
// whole-string array, embedded string, escape, illegal syntax, dangling
// reference) each get one case, plus E2/E3/E4 renders and collectRefs.

const CTX = {
  input: {
    path: 'a.md',
    limit: 5,
    flag: true,
    tags: ['x', 'y'],
    config: { depth: 2, mode: 'fast' },
  },
  nodes: {
    read: { content: 'l1\nl2\nl3', body: { size: 3 }, items: [1, 2] },
    cond: { branch: 'then' },
  },
}

describe('renderTemplate — whole-string replacement keeps JSON type', () => {
  it('E4: a whole-string input reference yields the number, not a string', () => {
    const result = renderTemplate('{{input.limit}}', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBe(5)
  })

  it('case 1: a whole-string object reference yields the object', () => {
    const result = renderTemplate('{{input.config}}', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ depth: 2, mode: 'fast' })
  })

  it('case 2: a whole-string array reference yields the array', () => {
    const result = renderTemplate('{{input.tags}}', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual(['x', 'y'])
  })

  it('surrounding whitespace is trimmed before the whole-string test', () => {
    const result = renderTemplate('  {{nodes.read.output}}  ', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ content: 'l1\nl2\nl3', body: { size: 3 }, items: [1, 2] })
  })

  it('subpaths navigate object keys and array indexes', () => {
    const result = renderTemplate('{{nodes.read.output.body.size}}', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBe(3)
    const item = renderTemplate('{{nodes.read.output.items.0}}', CTX)
    expect(item.ok).toBe(true)
    if (item.ok) expect(item.value).toBe(1)
  })

  it('a whole-string null value stays null', () => {
    const result = renderTemplate('{{nodes.read.output.deep}}', {
      input: {},
      nodes: { read: { deep: null } },
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBeNull()
  })
})

describe('renderTemplate — embedded replacement stringifies', () => {
  it('E2: literals and one replacement concatenate with JSON.stringify for objects', () => {
    const result = renderTemplate('# Report\n{{nodes.read.output.content}}\n(end)', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBe('# Report\nl1\nl2\nl3\n(end)')
  })

  it('numbers and booleans stringify via String(), arrays and objects via JSON.stringify', () => {
    const result = renderTemplate('{{input.limit}}-{{input.flag}}/{{input.tags}}', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBe('5-true/["x","y"]')
  })

  it('case 6: a dangling reference fails as TEMPLATE_UNRESOLVED', () => {
    const result = renderTemplate('{{nodes.ghost.output}}', CTX)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('TEMPLATE_UNRESOLVED')
  })

  it('an embedded null or missing subpath fails as TEMPLATE_UNRESOLVED', () => {
    const nulled = renderTemplate('v={{nodes.read.output}}', { input: {}, nodes: { read: null } })
    expect(nulled.ok).toBe(false)
    if (!nulled.ok) expect(nulled.code).toBe('TEMPLATE_UNRESOLVED')
    const missing = renderTemplate('v={{input.nosuch}}', CTX)
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.code).toBe('TEMPLATE_UNRESOLVED')
  })

  it('renders strings nested anywhere inside a params object', () => {
    const result = renderTemplate({ path: 'a.md', opts: { q: '{{input.path}}', n: 1 } }, CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ path: 'a.md', opts: { q: 'a.md', n: 1 } })
  })
})

describe('renderTemplate — escapes and plain text', () => {
  it('E3: \\{{ escapes a literal brace pair and a bare }} stays text', () => {
    const result = renderTemplate('\\{{ not a ref }} and }} stays', CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toBe('{{ not a ref }} and }} stays')
  })

  it('\\\\ collapses to one backslash and \\x keeps both characters', () => {
    const a = renderTemplate('a\\\\b', CTX)
    expect(a.ok).toBe(true)
    if (a.ok) expect(a.value).toBe('a\\b')
    const b = renderTemplate('a\\nb', CTX)
    expect(b.ok).toBe(true)
    if (b.ok) expect(b.value).toBe('a\\nb')
  })

  it('non-string leaves pass through untouched', () => {
    const result = renderTemplate({ n: 5, b: false, nil: null, arr: [1, 'x'] }, CTX)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ n: 5, b: false, nil: null, arr: [1, 'x'] })
  })
})

describe('renderTemplate — illegal syntax', () => {
  it('case 5: an empty path and an unclosed opener fail as TEMPLATE_SYNTAX', () => {
    for (const bad of ['{{}}', '{{ }}', '{{input.q', '{{run.x}}', '{{nodes..output}}']) {
      const result = renderTemplate(bad, CTX)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.code).toBe('TEMPLATE_SYNTAX')
    }
  })
})

describe('collectRefs', () => {
  it('collects input and nodes references with their subpaths', () => {
    const result = collectRefs({
      path: '{{input.path}}',
      content: '{{nodes.read.output.content}}',
      branch: '{{nodes.cond.output}}',
      deep: ['{{nodes.read.output.items.1}}', 'plain'],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.refs).toEqual([
        { root: 'input', field: 'path' },
        { root: 'nodes', node: 'read', path: ['content'] },
        { root: 'nodes', node: 'cond', path: [] },
        { root: 'nodes', node: 'read', path: ['items', '1'] },
      ])
    }
  })

  it('reports a syntax error with the JSON path of the offending string', () => {
    const result = collectRefs({ opts: { q: '{{input.q' } })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('TEMPLATE_SYNTAX')
      expect(result.error.at).toBe('opts.q')
    }
  })
})

describe('parseTemplateString', () => {
  it('splits a string into text and reference segments in order', () => {
    const parsed = parseTemplateString('a{{ input.path }}b{{nodes.read.output}}')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.segments).toEqual([
        { kind: 'text', text: 'a' },
        { kind: 'ref', ref: { root: 'input', field: 'path' } },
        { kind: 'text', text: 'b' },
        { kind: 'ref', ref: { root: 'nodes', node: 'read', path: [] } },
      ])
    }
  })

  it('keeps text-only strings as a single text segment', () => {
    const parsed = parseTemplateString('copy.md')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.segments).toEqual([{ kind: 'text', text: 'copy.md' }])
  })

  it('rejects a missing output segment and illegal path characters', () => {
    for (const bad of ['{{nodes.n1}}', '{{nodes.n1.foo}}', '{{nodes.n1.out put}}', '{{input}}', '{{input.a.b}}']) {
      expect(parseTemplateString(bad).ok).toBe(false)
    }
  })
})
