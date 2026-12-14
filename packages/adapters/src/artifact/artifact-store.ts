/// <reference types="node" />

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { ARTIFACT_WRITE_FAILED, type ArtifactPort, type ArtifactSaveInput, type ArtifactSaveResult } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Filesystem `ArtifactPort` (specs/tools/SPEC.md R22〔2026-12-04 补〕, card
 * 大结果落盘): one file per over-budget tool result under
 * `<dataDir>/artifacts/<sessionId>/<toolCallId>-<name>`. Session ids name
 * directories and are validated like the snapshot store's; the
 * `<toolCallId>-<name>` file-name fragment is sanitized to
 * `[A-Za-z0-9._-]` (name capped at 80 characters). Writes go to a unique
 * temp file and are renamed into place, so a reader never observes a partial
 * artifact. Pure `node:fs` — no other host surface.
 */

/** Directory and file-name fragments may only use these characters. */
const SAFE_FRAGMENT = /^[A-Za-z0-9._-]+$/

/** The content label never exceeds this many characters in a file name. */
const NAME_MAX_CHARS = 80

/** The tool-call id fragment is capped separately (ids can be long). */
const CALL_ID_MAX_CHARS = 80

function sanitizeFragment(kind: 'name' | 'toolCallId', raw: string, maxChars: number): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, maxChars)
  if (cleaned === '' || cleaned === '.' || cleaned === '..') {
    throw new AdapterError(ARTIFACT_WRITE_FAILED, `artifact ${kind} sanitizes to an unsafe file name: '${raw}'`)
  }
  return cleaned
}

/**
 * Build the filesystem artifact store over the host data directory
 * (`dataDir`): artifacts land under `<dataDir>/artifacts/<sessionId>/`,
 * created on demand. `save` is durable by the time it resolves; `load`
 * answers `null` for unknown or removed ids. Every refusal carries code
 * `ARTIFACT_WRITE_FAILED` (load misses are `null`, not errors, per the port
 * contract).
 */
export function createNodeArtifactPort(artifactRoot: string): ArtifactPort {
  // The composition root passes the data directory; the store owns the
  // `artifacts/` segment of the layout (SPEC.md R22).
  const rootDir = path.join(artifactRoot, 'artifacts')
  const sessionDirOf = (sessionId: string): string => {
    if (!SAFE_FRAGMENT.test(sessionId) || sessionId.startsWith('.')) {
      throw new AdapterError(ARTIFACT_WRITE_FAILED, `session id '${sessionId}' is not filesystem-safe`)
    }
    return path.join(rootDir, sessionId)
  }
  let tempCounter = 0
  return {
    async save(input: ArtifactSaveInput): Promise<ArtifactSaveResult> {
      const sessionDir = sessionDirOf(input.sessionId)
      const fileName = `${sanitizeFragment('toolCallId', input.toolCallId, CALL_ID_MAX_CHARS)}-${sanitizeFragment('name', input.name, NAME_MAX_CHARS)}`
      const target = path.join(sessionDir, fileName)
      try {
        await mkdir(sessionDir, { recursive: true })
        const temp = `${target}.${Date.now()}.${(tempCounter += 1)}.tmp`
        await writeFile(temp, input.bytes)
        await rename(temp, target)
      } catch (error) {
        if (error instanceof AdapterError) throw error
        const detail = error instanceof Error ? error.message : String(error)
        throw new AdapterError(ARTIFACT_WRITE_FAILED, `writing artifact for call '${input.toolCallId}' failed: ${detail}`)
      }
      const bytes = typeof input.bytes === 'string' ? Buffer.byteLength(input.bytes, 'utf8') : input.bytes.byteLength
      // Forward slashes even on Windows: the path is model-facing and flows
      // into run-command/read-file suggestions.
      const relative = ['artifacts', input.sessionId, fileName].join('/')
      return { id: relative, path: relative, sizeBytes: bytes }
    },

    async load(id: string): Promise<Uint8Array | null> {
      if (id === '' || id.startsWith('/') || id.includes('\\') || id.includes('\0') || id.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
        throw new AdapterError(ARTIFACT_WRITE_FAILED, `artifact id '${id}' is not a root-relative store path`)
      }
      try {
        const buffer = await readFile(path.join(rootDir, ...id.split('/').slice(1)))
        return new Uint8Array(buffer)
      } catch {
        return null
      }
    },
  }
}
