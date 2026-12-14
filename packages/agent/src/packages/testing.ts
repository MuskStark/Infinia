/**
 * Test fixtures for the package domain (cards R10.1/R10.2): a WebCrypto
 * SHA-256, `.ipk` bytes built with fflate and the E1 manifest/package
 * builders. Imported directly by the tests; kept out of the domain index.
 */
import { strToU8, zipSync } from 'fflate'

import type { Sha256 } from '@infinia/v2-protocol'

/** Lowercase-hex SHA-256 over WebCrypto (the core itself never hashes). */
export const webSha256: Sha256 = async (bytes) => {
  // A copy into a buffer-backed view: WebCrypto does not take a view that
  // may be backed by a `SharedArrayBuffer`.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Builds `.ipk` bytes; `level: 0` stores every entry, `level: 6` deflates. */
export function buildIpk(files: Record<string, string | Uint8Array>, options?: { level?: 0 | 6 }): Uint8Array {
  const parts: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(files)) {
    parts[name] = typeof content === 'string' ? strToU8(content) : content
  }
  return zipSync(parts, { level: options?.level ?? 6 })
}

/** `n` zero bytes — E8's over-limit payload feeds these directly. */
export function zeros(n: number): Uint8Array {
  return new Uint8Array(n)
}

/** The E1 manifest, verbatim from specs/packages E1. */
export function e1ManifestJson(): string {
  return JSON.stringify({
    kind: 'infinia-plugin',
    specVersion: 1,
    id: 'app.infinia.doc-tools',
    name: 'Doc Tools',
    description: 'Docs.',
    version: '1.2.0',
    mcpServers: [
      { name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', args: ['--quiet'] },
      { name: 'remote', transport: 'http', url: 'https://api.example.com/mcp' },
    ],
    skills: [{ path: 'skills/doc-writer' }],
  })
}

const WRITER_MJS = 'export const hello = "writer"\n'
const DOC_WRITER_SKILL = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'

/** The full E1 package: manifest, stdio entry and one valid SKILL.md. */
export function e1Package(options?: { level?: 0 | 6 }): Uint8Array {
  return buildIpk(
    { 'plugin.json': e1ManifestJson(), 'mcp/writer.mjs': WRITER_MJS, 'skills/doc-writer/SKILL.md': DOC_WRITER_SKILL },
    options,
  )
}
