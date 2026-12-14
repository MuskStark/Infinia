import { promises as fs } from 'node:fs'
import path from 'node:path'

import type { SnapshotRecord, SnapshotStore } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Filesystem `SnapshotStore` (S-15 R32–R35, card 工作区快照). Layout under the
 * snapshot root handed in by the composition root (usually
 * `<dataDir>/snapshots`): `<sessionId>/<callId>/<relativePath>` for the byte
 * copies plus `<sessionId>/manifest.jsonl` — one append-only JSON line per
 * save. The manifest is the source of save order, so `load`/`list` can answer
 * "earliest baseline per path" without directory mtimes.
 */

/** One manifest line: exactly the `SnapshotRecord` fields. */
interface ManifestEntry extends SnapshotRecord {}

/** Session and call ids name directories; keep them filesystem-safe. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function assertId(kind: 'sessionId' | 'callId', value: string): void {
  if (!ID_PATTERN.test(value)) {
    throw new AdapterError('PATH_INVALID', `${kind} '${value}' is not filesystem-safe`)
  }
}

/** Validate a workspace-relative snapshot path (`/` segments, no escape). */
function assertRelativePath(relativePath: string): void {
  if (
    relativePath === '' ||
    relativePath.startsWith('/') ||
    relativePath.includes('\\') ||
    relativePath.includes('\0') ||
    relativePath.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new AdapterError('PATH_INVALID', `snapshot path '${relativePath}' is not root-relative`)
  }
}

/** Read the manifest as entries, skipping blank or corrupt lines. */
async function readManifest(sessionDir: string): Promise<ManifestEntry[]> {
  let text: string
  try {
    text = await fs.readFile(path.join(sessionDir, 'manifest.jsonl'), 'utf8')
  } catch {
    return []
  }
  const entries: ManifestEntry[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>
      if (
        typeof parsed.callId === 'string' &&
        typeof parsed.path === 'string' &&
        typeof parsed.sizeBytes === 'number' &&
        typeof parsed.savedAt === 'string'
      ) {
        entries.push({
          callId: parsed.callId,
          path: parsed.path,
          sizeBytes: parsed.sizeBytes,
          savedAt: parsed.savedAt,
        })
      }
    } catch {
      // A torn tail line (crash between bytes and manifest) is skipped.
    }
  }
  return entries
}

async function writeManifest(sessionDir: string, entries: ManifestEntry[]): Promise<void> {
  const text = entries.map((entry) => JSON.stringify(entry)).join('\n')
  await fs.writeFile(path.join(sessionDir, 'manifest.jsonl'), text === '' ? '' : `${text}\n`, 'utf8')
}

/** Drop every stored copy of `relativePath` from the session directory. */
async function removeCopies(sessionDir: string, entries: ManifestEntry[], relativePath: string): Promise<void> {
  for (const entry of entries) {
    if (entry.path !== relativePath) continue
    assertId('callId', entry.callId)
    assertRelativePath(entry.path)
    await fs.rm(path.join(sessionDir, entry.callId, entry.path), { recursive: true, force: true })
  }
}

/**
 * Build the filesystem snapshot store rooted at `snapshotRoot` (created on
 * demand). All methods are durable by the time they resolve.
 */
export function createFsSnapshotStore(snapshotRoot: string): SnapshotStore {
  const sessionDirOf = (sessionId: string): string => {
    assertId('sessionId', sessionId)
    return path.join(snapshotRoot, sessionId)
  }
  return {
    async save(sessionId, callId, relativePath, bytes) {
      assertId('callId', callId)
      assertRelativePath(relativePath)
      const sessionDir = sessionDirOf(sessionId)
      const entries = await readManifest(sessionDir)
      // R32: a later save never shadows the earliest baseline of a path.
      if (entries.some((entry) => entry.path === relativePath)) return
      const target = path.join(sessionDir, callId, relativePath)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, bytes)
      entries.push({
        callId,
        path: relativePath,
        sizeBytes: bytes.byteLength,
        savedAt: new Date().toISOString(),
      })
      await writeManifest(sessionDir, entries)
    },

    async load(sessionId, relativePath) {
      assertRelativePath(relativePath)
      const sessionDir = sessionDirOf(sessionId)
      const entries = await readManifest(sessionDir)
      const earliest = entries
        .filter((entry) => entry.path === relativePath)
        .sort((a, b) => (a.savedAt < b.savedAt ? -1 : a.savedAt > b.savedAt ? 1 : 0))[0]
      if (earliest === undefined) return null
      assertId('callId', earliest.callId)
      try {
        const buffer = await fs.readFile(path.join(sessionDir, earliest.callId, relativePath))
        return new Uint8Array(buffer)
      } catch {
        return null
      }
    },

    async list(sessionId) {
      const sessionDir = sessionDirOf(sessionId)
      const entries = await readManifest(sessionDir)
      const kept: SnapshotRecord[] = []
      for (const entry of entries) {
        assertId('callId', entry.callId)
        assertRelativePath(entry.path)
        try {
          const stats = await fs.stat(path.join(sessionDir, entry.callId, entry.path))
          if (stats.isFile()) kept.push(entry)
        } catch {
          // Bytes lost (manual deletion): the entry is no longer a baseline.
        }
      }
      return kept.sort((a, b) => (a.savedAt < b.savedAt ? -1 : a.savedAt > b.savedAt ? 1 : 0))
    },

    async clear(sessionId, relativePath) {
      const sessionDir = sessionDirOf(sessionId)
      if (relativePath === undefined) {
        await fs.rm(sessionDir, { recursive: true, force: true })
        return
      }
      assertRelativePath(relativePath)
      const entries = await readManifest(sessionDir)
      if (entries.length === 0) return
      await removeCopies(sessionDir, entries, relativePath)
      await writeManifest(
        sessionDir,
        entries.filter((entry) => entry.path !== relativePath),
      )
    },
  }
}
