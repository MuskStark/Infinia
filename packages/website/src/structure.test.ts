import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * Structural rules of the website source (S-25 E6 second half, E19): no
 * colour literal anywhere, and no user-facing sentence outside the i18n
 * tables — components speak only through `t(...)`.
 */

const SRC = import.meta.dirname

function sourceFiles(dir: string, extensions: string[], skip: string[] = []): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (skip.some((part) => full.includes(part))) continue
    if (statSync(full).isDirectory()) found.push(...sourceFiles(full, extensions, skip))
    else if (extensions.some((extension) => name.endsWith(extension))) found.push(full)
  }
  return found
}

const COMPONENT_EXTENSIONS = ['.ts', '.tsx']

describe('E19 no colour literals', () => {
  it('uses semantic tokens only, in every source and stylesheet file', () => {
    const files = sourceFiles(SRC, [...COMPONENT_EXTENSIONS, '.css'], ['.test.'])
    expect(files.length).toBeGreaterThan(10)
    const offenders: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      if (/#[0-9a-fA-F]{3,8}\b/.test(text)) offenders.push(`${file}: hex colour`)
      if (/rgba?\(/.test(text)) offenders.push(`${file}: rgb() colour`)
      if (/oklch\(/.test(text)) offenders.push(`${file}: oklch() colour`)
    }
    expect(offenders).toEqual([])
  })
})

describe('E6 user-facing text lives in the i18n tables', () => {
  const TEXT_ATTRIBUTES = new Set(['alt', 'aria-label', 'title', 'placeholder', 'label'])

  it('has no literal sentence in a component outside src/i18n', () => {
    const files = sourceFiles(SRC, COMPONENT_EXTENSIONS, ['i18n', '.test.'])
    const offenders: string[] = []
    for (const file of files) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node) && /[\p{L}\p{Script=Han}]/u.test(node.text)) {
          offenders.push(`${file}:${source.getLineAndCharacterOfPosition(node.pos).line + 1} text "${node.text.trim()}"`)
        }
        if (ts.isJsxAttribute(node) && !ts.isJsxNamespacedName(node.name) && TEXT_ATTRIBUTES.has(node.name.text)) {
          const value = node.initializer
          if (value !== undefined && ts.isStringLiteral(value) && value.text.trim() !== '') {
            offenders.push(`${file}:${source.getLineAndCharacterOfPosition(node.pos).line + 1} ${node.name.text}="${value.text}"`)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(offenders).toEqual([])
  })

  it('gives every language the same keys', async () => {
    const { en, zh } = await import('./i18n/index.js')
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const key of Object.keys(zh)) expect(typeof en[key as keyof typeof en]).toBe('string')
  })
})
