/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The sheet is plain CSS with one namespace (`qs-`), so the rules that keep it
// honest are structural — the excel-app collision incident (card R8.4) applies
// here too: a class defined twice in one sheet is drift.

const here = dirname(fileURLToPath(import.meta.url))
const sheets = readdirSync(here).filter(name => name.endsWith('.css') && name !== 'tokens.css').sort()

interface Rule {
  readonly file: string
  readonly compounds: readonly string[]
}

/** Every innermost rule's selectors as compounds; at-rule preludes and comments are skipped. */
function rulesOf(file: string): Rule[] {
  const text = readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const prelude = match[1] ?? ''
    if (prelude.includes('@')) continue
    for (const selector of prelude.split(',')) {
      const compounds = selector.trim().split(/[>+~\s]+/).filter(part => part.length > 0)
      if (compounds.length > 0) rules.push({ file, compounds })
    }
  }
  return rules
}

function classesOf(compound: string): readonly string[] {
  return [...compound.matchAll(/\.([A-Za-z_][\w-]*)/g)]
    .map(match => match[1])
    .filter((name): name is string => name !== undefined && !name.startsWith('is-'))
}

const rules = sheets.flatMap(rulesOf)

describe('qrsync stylesheets', () => {
  it('a class is defined in one sheet only', () => {
    const definedIn = new Map<string, string>()
    const collisions: string[] = []
    for (const rule of rules) {
      const subject = rule.compounds[0]
      if (rule.compounds.length !== 1 || subject === undefined || subject.includes(':')) continue
      for (const name of classesOf(subject)) {
        const first = definedIn.get(name)
        if (first === undefined || first === rule.file) definedIn.set(name, rule.file)
        else collisions.push(`.${name} in ${first} and ${rule.file}`)
      }
    }
    expect(collisions).toEqual([])
  })

  it('every qs- class the components use is styled', () => {
    const styled = new Set(rules.flatMap(rule => rule.compounds.flatMap(classesOf)))
    const src = dirname(here)
    const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(path => /\.tsx$/.test(path) && !/\.test\.|styles\//.test(path))
      .map(path => readFileSync(join(src, path), 'utf8').replace(/\b(?!className\b)[\w-]+="[^"]*"/g, ''))
      .join('\n')
    const used = new Set(sources.match(/\bqs-[a-z0-9-]+/g) ?? [])
    expect([...used].filter(name => !styled.has(name)).sort()).toEqual([])
  })
})
