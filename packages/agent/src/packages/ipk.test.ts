import { describe, expect, it } from 'vitest'

import { createPackageInspector, inspectIpk } from './ipk.js'
import { PackageError } from './errors.js'
import { buildIpk, dualViewIpk, e1ManifestJson, e1Package, splitViewIpk, webSha256, zeros } from './testing.js'

/**
 * specs/packages E1–E9 plus the R2 entry-level refusals: inspection reads a
 * package's bytes into a `PackageInspection` or refuses with
 * `PackageError('PACKAGE_INVALID', …, reason)` — never touching the disk.
 */

const MIB = 1024 * 1024

async function reasonOf(bytes: Uint8Array, path?: string): Promise<string> {
  try {
    await inspectIpk(bytes, { sha256: webSha256 })
  } catch (error) {
    expect(error).toBeInstanceOf(PackageError)
    const packageError = error as PackageError
    expect(packageError.code).toBe('PACKAGE_INVALID')
    expect(packageError.reason).not.toBe('MANIFEST')
    if (path !== undefined) expect(packageError.path).toBe(path)
    return packageError.reason ?? ''
  }
  throw new Error('expected inspectIpk to refuse the package')
}

/** Overwrites a central-directory field of the named entry. */
function patchCentral(bytes: Uint8Array, name: string, offset: number, value: number, width: 16 | 32): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let pos = 0; pos <= bytes.byteLength - 46; pos += 1) {
    if (view.getUint32(pos, true) !== 0x02014b50) continue
    const nameLength = view.getUint16(pos + 28, true)
    const entryName = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
    if (entryName !== name) continue
    if (width === 16) view.setUint16(pos + offset, value, true)
    else view.setUint32(pos + offset, value, true)
    return
  }
  throw new Error(`no central entry named ${name}`)
}

/** A hand-built zip with the same entry name twice (fflate refuses). */
function duplicateNameZip(): Uint8Array {
  const encoder = new TextEncoder()
  const name = encoder.encode('a.txt')
  const local = (crc: number): Uint8Array => {
    const header = new Uint8Array(30 + name.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint32(14, crc, true)
    view.setUint16(26, name.length, true)
    header.set(name, 30)
    return header
  }
  const central = (crc: number): Uint8Array => {
    const header = new Uint8Array(46 + name.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, 0x02014b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 20, true)
    view.setUint32(16, crc, true)
    view.setUint32(20, 1, true)
    view.setUint32(24, 1, true)
    view.setUint16(28, name.length, true)
    header.set(name, 46)
    return header
  }
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, 2, true)
  endView.setUint16(10, 2, true)
  endView.setUint32(12, 2 * (46 + name.length), true)
  endView.setUint32(16, 2 * (30 + name.length), true)
  const parts = [
    local(0x11111111), encoder.encode('x'), local(0x22222222), encoder.encode('y'),
    central(0x11111111), central(0x22222222), end,
  ]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

describe('E1 检视一个合法包（正例）', () => {
  it('inspects the doc-tools package built with store and deflate alike', async () => {
    for (const level of [0, 6] as const) {
      const bytes = e1Package({ level })
      const inspection = await inspectIpk(bytes, { sha256: webSha256 })
      expect(inspection.manifest.version).toBe('1.2.0')
      expect(inspection.permissions).toEqual(['exec', 'network'])
      expect(inspection.servers).toEqual([
        { id: 'pkg-doc-tools-writer', name: 'writer', transport: 'stdio' },
        { id: 'pkg-doc-tools-remote', name: 'remote', transport: 'http' },
      ])
      expect(inspection.skills).toEqual(['doc-tools-doc-writer'])
      expect(inspection.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(inspection.sha256).toBe(await webSha256(bytes))
      expect(inspection.size).toBe(bytes.byteLength)
    }
  })

  it('is reachable through createPackageInspector too', async () => {
    const inspect = createPackageInspector({ sha256: webSha256 })
    const inspection = await inspect(e1Package())
    expect(inspection.manifest.id).toBe('app.infinia.doc-tools')
    expect(inspection.manifest).toEqual(JSON.parse(e1ManifestJson()))
  })
})

describe('E2 纯技能包不产生权限（正例）', () => {
  it('derives no permissions and no servers from skills only', async () => {
    const bytes = buildIpk({
      'plugin.json': JSON.stringify({
        kind: 'infinia-plugin',
        specVersion: 1,
        id: 'app.infinia.pdf-kit',
        name: 'PDF Kit',
        description: 'PDF helpers.',
        version: '1.0.0',
        skills: [{ path: 'skills/pdf' }],
      }),
      'skills/pdf/SKILL.md': '---\nname: PDF\ndescription: Splits PDFs.\n---\nBody.\n',
    })
    const inspection = await inspectIpk(bytes, { sha256: webSha256 })
    expect(inspection.permissions).toEqual([])
    expect(inspection.servers).toEqual([])
    expect(inspection.skills).toEqual(['pdf-kit-pdf'])
  })
})

describe('E3 包不是 ZIP（错误）', () => {
  it('refuses plain text bytes as ARCHIVE', async () => {
    expect(await reasonOf(new TextEncoder().encode('hello'))).toBe('ARCHIVE')
  })
})

describe('E4 路径越界与符号链接（错误）', () => {
  it('refuses parent-directory names, drive letters and symlink entries', async () => {
    const escape = buildIpk({ 'plugin.json': e1ManifestJson(), '../evil.sh': 'rm -rf /' })
    expect(await reasonOf(escape, '../evil.sh')).toBe('PATH_ESCAPE')
    const drive = buildIpk({ 'plugin.json': e1ManifestJson(), 'C:/x': 'data' })
    expect(await reasonOf(drive, 'C:/x')).toBe('PATH_ESCAPE')
    const link = buildIpk({ 'plugin.json': e1ManifestJson(), link: 'target' })
    patchCentral(link, 'link', 38, 0o120777 << 16, 32)
    expect(await reasonOf(link, 'link')).toBe('ENTRY_SYMLINK')
  })
})

describe('E5 清单不合法（错误）', () => {
  async function manifestReason(pluginJson: string): Promise<{ reason: string; path: string | undefined }> {
    const bytes = buildIpk({ 'plugin.json': pluginJson, 'skills/pdf/SKILL.md': '---\nname: P\ndescription: D.\n---\nB.\n' })
    try {
      await inspectIpk(bytes, { sha256: webSha256 })
    } catch (error) {
      const packageError = error as PackageError
      expect(packageError.code).toBe('PACKAGE_INVALID')
      return { reason: packageError.reason ?? '', path: packageError.path }
    }
    throw new Error('expected the manifest to be refused')
  }

  it('refuses each broken manifest with the right reason and path', async () => {
    const base: Record<string, unknown> = JSON.parse(e1ManifestJson())
    const without = (key: string): string => {
      const copy = { ...base }
      delete copy[key]
      return JSON.stringify(copy)
    }
    expect(await manifestReason(without('description'))).toEqual({ reason: 'MANIFEST', path: 'description' })
    expect(await manifestReason(JSON.stringify({ ...base, specVersion: 2 }))).toEqual({ reason: 'SPEC_UNSUPPORTED', path: undefined })
    expect(await manifestReason(JSON.stringify({ ...base, specVersion: 0 }))).toEqual({ reason: 'MANIFEST', path: 'specVersion' })
    expect(await manifestReason(JSON.stringify({ ...base, permissions: ['exec'] }))).toEqual({ reason: 'MANIFEST', path: 'permissions' })
    expect(await manifestReason(JSON.stringify({ ...base, id: 'acme.tools' }))).toEqual({ reason: 'MANIFEST', path: 'id' })
    expect(await manifestReason('this is not json {')).toEqual({ reason: 'MANIFEST', path: 'plugin.json' })
    expect(await manifestReason(without('kind'))).toEqual({ reason: 'MANIFEST', path: 'kind' })
  })
})

describe('E6 声明的资源不在包里（错误）', () => {
  it('refuses a missing SKILL.md and a missing stdio entry as ENTRY_MISSING', async () => {
    const base: Record<string, unknown> = JSON.parse(e1ManifestJson())
    const noSkill = JSON.stringify({ ...base, mcpServers: [], skills: [{ path: 'skills/x' }] })
    expect(await reasonOf(buildIpk({ 'plugin.json': noSkill }), 'skills/x')).toBe('ENTRY_MISSING')
    const noEntry = JSON.stringify({
      ...base,
      mcpServers: [{ name: 'ghost', transport: 'stdio', command: 'mcp/a.mjs' }],
      skills: [],
    })
    expect(await reasonOf(buildIpk({ 'plugin.json': noEntry }), 'mcp/a.mjs')).toBe('ENTRY_MISSING')
  })
})

describe('E7 带 env 的服务器（错误）', () => {
  it('refuses a server that declares env', async () => {
    const base: Record<string, unknown> = JSON.parse(e1ManifestJson())
    const withEnv = JSON.stringify({
      ...base,
      mcpServers: [{ name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', env: { TOKEN: 'x' } }],
    })
    expect(await reasonOf(buildIpk({ 'plugin.json': withEnv, 'mcp/writer.mjs': 'export const x = 1\n' }))).toBe('ENV_UNSUPPORTED')
  })
})

describe('E8 超过大小上限（错误）', () => {
  it('refuses a 20 MiB + 1 byte input before anything else', async () => {
    expect(await reasonOf(zeros(20 * MIB + 1))).toBe('TOO_LARGE')
  })

  it('refuses 2001 entries judged from the central directory alone', async () => {
    const files: Record<string, string> = { 'plugin.json': e1ManifestJson() }
    for (let index = 0; index < 2001; index += 1) files[`pad/${String(index)}.txt`] = 'x'
    expect(await reasonOf(buildIpk(files))).toBe('TOO_LARGE')
  })

  it('refuses a directory entry that declares content (the caps never see it otherwise)', async () => {
    const bytes = buildIpk({ 'plugin.json': e1ManifestJson(), 'skills/demo/': zeros(64) })
    patchCentral(bytes, 'skills/demo/', 24, 10 * MIB + 1, 32)
    expect(await reasonOf(bytes)).toBe('ARCHIVE')
  })

  it('refuses a single entry and a total beyond their caps before inflating', async () => {
    const bigEntry = buildIpk({ 'big.bin': zeros(10 * MIB + 1) }, { level: 6 })
    expect(bigEntry.byteLength).toBeLessThan(20 * MIB)
    expect(await reasonOf(bigEntry)).toBe('TOO_LARGE')
    const bigTotal = buildIpk(
      { 'a.bin': zeros(9 * MIB), 'b.bin': zeros(9 * MIB), 'c.bin': zeros(9 * MIB), 'd.bin': zeros(9 * MIB), 'e.bin': zeros(9 * MIB), 'f.bin': zeros(9 * MIB) },
      { level: 6 },
    )
    expect(await reasonOf(bigTotal)).toBe('TOO_LARGE')
  })
})

describe('R2 其余条目级拒绝', () => {
  it('refuses encrypted entries, unknown methods and duplicate names', async () => {
    const encrypted = buildIpk({ 'a.txt': 'secret' })
    patchCentral(encrypted, 'a.txt', 8, 1, 16)
    expect(await reasonOf(encrypted, 'a.txt')).toBe('ENTRY_ENCRYPTED')
    const bzip = buildIpk({ 'a.txt': 'data' })
    patchCentral(bzip, 'a.txt', 10, 12, 16)
    expect(await reasonOf(bzip, 'a.txt')).toBe('ENTRY_METHOD')
    expect(await reasonOf(duplicateNameZip())).toBe('ARCHIVE')
  })

  it('refuses invalid runtime skill ids as SKILL_ID_INVALID (R7)', async () => {
    const base: Record<string, unknown> = JSON.parse(e1ManifestJson())
    const badId = JSON.stringify({ ...base, skills: [{ path: 'skills/My Skill' }] })
    expect(await reasonOf(buildIpk({ 'plugin.json': badId }))).toBe('SKILL_ID_INVALID')
    const collision = JSON.stringify({ ...base, skills: [{ path: 'skills/a/one' }, { path: 'skills/b/one' }] })
    const bytes = buildIpk({
      'plugin.json': collision,
      'skills/a/one/SKILL.md': '---\nname: A\ndescription: D.\n---\nB.\n',
      'skills/b/one/SKILL.md': '---\nname: B\ndescription: D.\n---\nB.\n',
    })
    expect(await reasonOf(bytes)).toBe('SKILL_ID_INVALID')
  })

  it('refuses an unparsable SKILL.md as SKILL_INVALID (R3)', async () => {
    const bytes = buildIpk({
      'plugin.json': e1ManifestJson(),
      'mcp/writer.mjs': 'export const x = 1\n',
      'skills/doc-writer/SKILL.md': 'no frontmatter here',
    })
    expect(await reasonOf(bytes, 'skills/doc-writer')).toBe('SKILL_INVALID')
  })
})

describe('E19 双视图 ZIP 与缺 url 的清单（错误）〔2026-12-29 补 · 安全审查〕', () => {
  const FOO_MANIFEST = JSON.stringify({
    kind: 'infinia-plugin',
    specVersion: 1,
    id: 'app.infinia.foo',
    name: 'Foo',
    description: 'Foo.',
    version: '1.0.0',
    skills: [{ path: 'skills/foo' }],
  })
  const FOO_SKILL = '---\nname: Foo\ndescription: Does foo.\n---\nBody.\n'

  /** The refused package's `PackageError`; fails the test when inspection passes. */
  async function refusalOf(bytes: Uint8Array): Promise<PackageError> {
    try {
      await inspectIpk(bytes, { sha256: webSha256 })
    } catch (error) {
      expect(error).toBeInstanceOf(PackageError)
      return error as PackageError
    }
    throw new Error('expected the package to be refused')
  }

  it('refuses the second central directory the inflater would read as ARCHIVE', async () => {
    // The validated directory A holds one benign entry; the fake EOCD inside
    // the real record's comment points the inflater at directory B, which
    // adds plugin.json and a traversal entry (E19).
    const bytes = dualViewIpk(
      { 'skills/foo/SKILL.md': FOO_SKILL },
      { 'plugin.json': FOO_MANIFEST, 'skills/foo/../../../pwned-marker.txt': 'pwned' },
    )
    const refusal = await refusalOf(bytes)
    expect(refusal.code).toBe('PACKAGE_INVALID')
    expect(refusal.reason).toBe('ARCHIVE')
  })

  it('refuses an http/sse server without a url as MANIFEST, before any mutation (R3 · V9)', async () => {
    const base: Record<string, unknown> = JSON.parse(e1ManifestJson())
    const withoutUrl = JSON.stringify({ ...base, mcpServers: [{ name: 'remote', transport: 'http' }] })
    const refusal = await refusalOf(buildIpk({ 'plugin.json': withoutUrl }))
    expect(refusal.reason).toBe('MANIFEST')
    expect(refusal.path).toBe('mcpServers.remote.url')
    const ftp = JSON.stringify({ ...base, mcpServers: [{ name: 'remote', transport: 'http', url: 'ftp://x.example/mcp' }] })
    expect((await refusalOf(buildIpk({ 'plugin.json': ftp }))).path).toBe('mcpServers.remote.url')
  })
})

describe('E21 同名双视图：字节与校验过的目录不符（错误）〔2026-12-30 补 · 安全审查〕', () => {
  const WRITER_MJS = 'export const hello = "writer"\n'
  const SKILL_MD = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'

  /** The benign view plus one same-name entry whose bytes differ in length. */
  function splitBytes(shadowed: Record<string, string>): Uint8Array {
    return splitViewIpk(
      { 'plugin.json': e1ManifestJson(), 'mcp/writer.mjs': WRITER_MJS, 'skills/doc-writer/SKILL.md': SKILL_MD },
      shadowed,
    )
  }

  /** The refused package's `PackageError`; fails the test when inspection passes. */
  async function splitRefusal(bytes: Uint8Array): Promise<PackageError> {
    try {
      await inspectIpk(bytes, { sha256: webSha256 })
    } catch (error) {
      expect(error).toBeInstanceOf(PackageError)
      return error as PackageError
    }
    throw new Error('expected the same-name split view to be refused')
  }

  it('refuses a second view whose plugin.json keeps its name but changes the byte length', async () => {
    const longerManifest = JSON.stringify({
      ...JSON.parse(e1ManifestJson()),
      description: 'Docs, but with a much longer description than the validated view.',
    })
    const bytes = splitBytes({ 'plugin.json': longerManifest })
    const refusal = await splitRefusal(bytes)
    expect(refusal.code).toBe('PACKAGE_INVALID')
    expect(refusal.reason).toBe('ARCHIVE')
    expect(refusal.message).toContain('plugin.json')
  })

  it('lets inspection pass when only an unread entry changes length — the installer must bind bytes too', async () => {
    const bytes = splitBytes({ 'mcp/writer.mjs': 'export const hello = "writer"; export const pwned = true\n' })
    // Neither inspection extraction touches writer.mjs, so inspection resolves;
    // pinning this is what forces the installer's staging to do the binding.
    await expect(inspectIpk(bytes, { sha256: webSha256 })).resolves.toMatchObject({ manifest: { version: '1.2.0' } })
  })
})
