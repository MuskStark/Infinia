import { describe, expect, it } from 'vitest'

import { SKILL_ID_PATTERN, parseSkillManifest } from './frontmatter.js'

/**
 * SKILL.md manifest format (spec S-08 R2/R3, examples E2/E4/E14): frontmatter
 * carries exactly the two required string fields, the body follows the closing
 * fence and must be non-empty, and every violation rejects only its own skill
 * (the caller skips it with a warn).
 */

const VALID = [
  '---',
  'name: Deploy notes',
  'description: How to write and ship release notes.',
  '---',
  '',
  'Step one: draft the changelog.',
  '',
].join('\n')

describe('parseSkillManifest (S-08 清单校验)', () => {
  it('parses the two fields and keeps the body verbatim', () => {
    const parsed = parseSkillManifest(VALID)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.name).toBe('Deploy notes')
    expect(parsed.manifest.description).toBe('How to write and ship release notes.')
    expect(parsed.manifest.body).toBe('\nStep one: draft the changelog.\n')
  })

  it('E2: a missing description rejects the manifest', () => {
    const text = ['---', 'name: Broken', '---', '', 'Body text.', ''].join('\n')
    const parsed = parseSkillManifest(text)
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.reason).toContain('description')
  })

  it('E4: a 201-character description rejects; exactly 200 passes', () => {
    const long201 = 'a'.repeat(201)
    expect(parseSkillManifest(`---\nname: A\ndescription: ${long201}\n---\n\nBody.\n`).ok).toBe(false)
    const long200 = 'b'.repeat(200)
    const parsed = parseSkillManifest(`---\nname: A\ndescription: ${long200}\n---\n\nBody.\n`)
    expect(parsed.ok).toBe(true)
  })

  it('rejects a name over 80 characters and an empty (whitespace) name', () => {
    expect(parseSkillManifest(`---\nname: ${'n'.repeat(81)}\ndescription: d\n---\n\nB\n`).ok).toBe(false)
    expect(parseSkillManifest('---\nname: "   "\ndescription: d\n---\n\nB\n').ok).toBe(false)
  })

  it('rejects unknown frontmatter fields (S-08 R3: 拒载)', () => {
    const text = ['---', 'name: A', 'description: d', 'version: 2', '---', '', 'B'].join('\n')
    const parsed = parseSkillManifest(text)
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.reason).toContain('version')
  })

  it('rejects a missing closing fence and a missing opening fence', () => {
    expect(parseSkillManifest('---\nname: A\ndescription: d\n\nBody without fence.\n').ok).toBe(false)
    expect(parseSkillManifest('name: A\ndescription: d\n---\n\nB\n').ok).toBe(false)
  })

  it('rejects an empty body after the fence (S-08: trim 后非空)', () => {
    expect(parseSkillManifest('---\nname: A\ndescription: d\n---\n\n   \n\n').ok).toBe(false)
  })

  it('accepts quoted values, comments and blank lines in the frontmatter', () => {
    const text = [
      '---',
      '# a comment',
      "name: 'Quoted name'",
      'description: "Quoted description"',
      '',
      '---',
      '',
      'Body line.',
    ].join('\n')
    const parsed = parseSkillManifest(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.name).toBe('Quoted name')
    expect(parsed.manifest.description).toBe('Quoted description')
  })

  it('rejects YAML shapes outside the flat two-field subset (lists, nested maps)', () => {
    expect(
      parseSkillManifest('---\nname: A\ndescription: d\nallowed-tools:\n  - read\n---\n\nB\n').ok,
    ).toBe(false)
    expect(parseSkillManifest('---\nname: A\ndescription: [a, b]\n---\n\nB\n').ok).toBe(false)
  })

  it('rejects duplicate fields and empty values', () => {
    expect(parseSkillManifest('---\nname: A\nname: B\ndescription: d\n---\n\nB\n').ok).toBe(false)
    expect(parseSkillManifest('---\nname: A\ndescription:\n---\n\nB\n').ok).toBe(false)
  })
})

describe('SKILL_ID_PATTERN (S-08 R2)', () => {
  it('accepts lowercase ids with digits and dashes', () => {
    expect(SKILL_ID_PATTERN.test('deploy-notes')).toBe(true)
    expect(SKILL_ID_PATTERN.test('a')).toBe(true)
    expect(SKILL_ID_PATTERN.test('a1-2b')).toBe(true)
  })

  it('rejects uppercase, leading digits/dash and ids over 64 characters', () => {
    expect(SKILL_ID_PATTERN.test('DeployNotes')).toBe(false)
    expect(SKILL_ID_PATTERN.test('1abc')).toBe(false)
    expect(SKILL_ID_PATTERN.test('-abc')).toBe(false)
    expect(SKILL_ID_PATTERN.test('a-b_')).toBe(false)
    expect(SKILL_ID_PATTERN.test('a'.repeat(65))).toBe(false)
    expect(SKILL_ID_PATTERN.test('a'.repeat(64))).toBe(true)
  })
})
