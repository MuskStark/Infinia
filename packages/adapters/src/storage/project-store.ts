import { JsonValueSchema } from '@infinia/v2-protocol'
import type { ProjectRecord, ProjectStorePort, StorePort } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * KV-backed `ProjectStorePort` (specs/projects 依赖与端口, card P1): the
 * project records live in the key-value half of the existing `StorePort`
 * under the `projects/` prefix — no new SQL table (the KV `list(prefix)`
 * already enumerates by prefix). Values are one JSON record per key; R2's
 * directory lookup scans the (small) prefix in storage order.
 */

/** Key prefix every project record lives under. */
export const PROJECT_KEY_PREFIX = 'projects/'

function keyOf(projectId: string): string {
  return `${PROJECT_KEY_PREFIX}${projectId}`
}

/** Parse and validate one stored record; corruption is never returned. */
function parseRecord(key: string, raw: unknown): ProjectRecord {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    Array.isArray(raw) ||
    typeof (raw as Record<string, unknown>)['id'] !== 'string' ||
    typeof (raw as Record<string, unknown>)['name'] !== 'string' ||
    typeof (raw as Record<string, unknown>)['directory'] !== 'string' ||
    typeof (raw as Record<string, unknown>)['createdAt'] !== 'string' ||
    typeof (raw as Record<string, unknown>)['updatedAt'] !== 'string'
  ) {
    throw new AdapterError('PROJECT_RECORD_CORRUPT', `invalid project record at '${key}'`)
  }
  return raw as unknown as ProjectRecord
}

export class KvProjectStore implements ProjectStorePort {
  private readonly store: StorePort

  constructor(store: StorePort) {
    this.store = store
  }

  async list(): Promise<ProjectRecord[]> {
    const keys = await this.store.list(PROJECT_KEY_PREFIX)
    const records: ProjectRecord[] = []
    for (const key of keys) {
      const raw = await this.store.get(key)
      if (raw === null) continue
      records.push(parseRecord(key, raw))
    }
    return records
  }

  async get(projectId: string): Promise<ProjectRecord | null> {
    const raw = await this.store.get(keyOf(projectId))
    return raw === null ? null : parseRecord(keyOf(projectId), raw)
  }

  async getByDirectory(directory: string): Promise<ProjectRecord | null> {
    for (const record of await this.list()) {
      if (record.directory === directory) return record
    }
    return null
  }

  async create(project: ProjectRecord): Promise<void> {
    await this.store.set(keyOf(project.id), JsonValueSchema.parse(project))
  }

  async update(project: ProjectRecord): Promise<void> {
    await this.store.set(keyOf(project.id), JsonValueSchema.parse(project))
  }

  async delete(projectId: string): Promise<void> {
    await this.store.delete(keyOf(projectId))
  }
}
