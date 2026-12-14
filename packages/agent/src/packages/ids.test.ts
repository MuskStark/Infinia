import { describe, expect, it } from 'vitest'

import type { PluginManifest } from '@infinia/v2-protocol'

import { isPackageServerId, packageServerId, packageSkillId, packageSlug, permissionsOf } from './ids.js'
import { webSha256 } from './testing.js'

/**
 * specs/packages R5–R7 and E9: the slug, the two runtime server-id shapes
 * (plain up to the full 64 characters, and the 63-character SHA-256
 * fallback `pkg-` + 52 + `-` + 6 hex), the skill-id concatenation and the
 * fixed `["exec","network"]` permission order.
 */

function manifestWith(servers: PluginManifest['mcpServers']): PluginManifest {
  return {
    kind: 'infinia-plugin',
    specVersion: 1,
    id: 'app.infinia.doc-tools',
    name: 'Doc Tools',
    description: 'Docs.',
    version: '1.0.0',
    ...(servers !== undefined ? { mcpServers: servers } : {}),
  }
}

/** 52 chars drawn from `[a-z0-9-]`, the hashed shape's middle. */
const HASH_MIDDLE = 'a-b'.repeat(17) + 'x'

describe('packageSlug / packageSkillId (E9, R6, R7)', () => {
  it('derives the slug by stripping the prefix and joining dots', () => {
    expect(packageSlug('app.infinia.a.b')).toBe('a-b')
    expect(packageSlug('app.infinia.doc-tools')).toBe('doc-tools')
  })

  it('concatenates slug and skill directory name verbatim', () => {
    expect(packageSkillId('app.infinia.a.b', 'My_Skill')).toBe('a-b-My_Skill')
    expect(packageSkillId('app.infinia.doc-tools', 'doc-writer')).toBe('doc-tools-doc-writer')
  })
})

describe('packageServerId (E9, R6)', () => {
  it('keeps the plain concatenation when it fits in 64 characters', async () => {
    expect(await packageServerId('app.infinia.doc-tools', 'writer', webSha256)).toBe('pkg-doc-tools-writer')
    expect(await packageServerId('app.infinia.a.b', 'srv', webSha256)).toBe('pkg-a-b-srv')
    // Exactly 64 characters: still the plain shape.
    const full64 = await packageServerId('app.infinia.a.b', 'n'.repeat(56), webSha256)
    expect(full64).toBe(`pkg-a-b-${'n'.repeat(56)}`)
    expect(full64).toHaveLength(64)
    expect(isPackageServerId(full64)).toBe(true)
  })

  it('falls back to the hashed shape when the full string exceeds 64', async () => {
    const longName = 's'.repeat(57) // pkg-a-b- + 57 → 65 characters
    const first = await packageServerId('app.infinia.a.b', longName, webSha256)
    const second = await packageServerId('app.infinia.a.b', longName, webSha256)
    expect(first).toMatch(new RegExp(`^pkg-[a-z0-9-]{52}-[0-9a-f]{6}$`))
    expect(first).toBe(second) // stable for the same input
    expect(first?.endsWith(`-${(await webSha256(new TextEncoder().encode(`pkg-a-b-${longName}`))).slice(0, 6)}`)).toBe(true)
  })
})

describe('isPackageServerId (R6 shapes)', () => {
  it('accepts both shapes, including a plain id of exactly 64 characters', () => {
    // The hashed shape's character set is a subset of the plain one, so a
    // 63-character hashed-form string also passes through the plain regex.
    expect(isPackageServerId('pkg-doc-tools-writer')).toBe(true)
    expect(isPackageServerId('pkg-a')).toBe(true)
    expect(isPackageServerId(`pkg-${HASH_MIDDLE}-1a2b3c`)).toBe(true)
    expect(isPackageServerId(`pkg-${'a'.repeat(60)}`)).toBe(true)
  })

  it('rejects everything that is not one of the two shapes', () => {
    expect(isPackageServerId('doc-tools-writer')).toBe(false)
    expect(isPackageServerId('m-1')).toBe(false)
    expect(isPackageServerId('pkg-')).toBe(false)
    expect(isPackageServerId('pkg--x')).toBe(false) // '-' cannot start the body
    expect(isPackageServerId('pkg-UPPER')).toBe(false)
    expect(isPackageServerId('pkg-with_underscore')).toBe(false)
    expect(isPackageServerId(`pkg-${'a'.repeat(61)}`)).toBe(false) // 65 characters
    expect(isPackageServerId('')).toBe(false)
  })
})

describe('permissionsOf (R5)', () => {
  it('derives nothing from a pure skill package (E2)', () => {
    expect(permissionsOf(manifestWith(undefined))).toEqual([])
    expect(permissionsOf(manifestWith([]))).toEqual([])
  })

  it('derives exec from stdio and network from http/sse, in the fixed order', () => {
    expect(permissionsOf(manifestWith([{ name: 'a', transport: 'stdio', command: 'bin/x' }]))).toEqual(['exec'])
    expect(permissionsOf(manifestWith([{ name: 'b', transport: 'http', url: 'https://x.example' }]))).toEqual(['network'])
    expect(permissionsOf(manifestWith([{ name: 'c', transport: 'sse', url: 'https://x.example' }]))).toEqual(['network'])
    expect(
      permissionsOf(
        manifestWith([
          { name: 'remote', transport: 'http', url: 'https://api.example.com/mcp' },
          { name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs' },
        ]),
      ),
    ).toEqual(['exec', 'network'])
  })
})

// `packageLaunchCommand` (R10/E16) is exercised in installer.test.ts next to
// the installed records it derives from.
