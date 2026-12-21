import type { AssemblerSnapshot } from '../protocol.js'

/** Receive progress persistence (specs/qrsync R16): unfinished sessions live
 *  in the App's IndexedDB (库 `infinia.qrsync`, store `sessions`, keyPath
 *  `sid`), written every 2 s and only when a sid's dirty key
 *  (`sid:totalChunks:recovered`) has changed; hydration restores them on
 *  mount and completion / 重新接收 deletes the record. The IndexedDB plumbing
 *  is one tiny adapter; the write policy is tested against an injected store. */

export interface SavedSession {
  readonly sid: string
  readonly updatedAt: number
  readonly snapshot: AssemblerSnapshot
}

/** The slice of IndexedDB the adapter uses; tests inject an in-memory fake. */
export interface SessionStore {
  list(): Promise<SavedSession[]>
  put(session: SavedSession): Promise<void>
  remove(sid: string): Promise<void>
}

const DB_NAME = 'infinia.qrsync'
const STORE_NAME = 'sessions'
const WRITE_INTERVAL_MS = 2000

export function dirtyKeyOf(snapshot: AssemblerSnapshot): string {
  const chunks = snapshot.chunks.length
  const total = snapshot.totalChunks ?? -1
  return `${snapshot.sid}:${total}:${chunks}`
}

/**
 * The write policy: `markDirty(sid, snapshot)` records the sid's current dirty
 * key; the 2 s flush writes only the sids whose key changed since their last
 * write. Hydrate lists everything and re-feeds the assembler; delete drops one
 * record. All callbacks arrive through `hooks` so the UI can react.
 */
export class SessionPersistence {
  private readonly store: SessionStore
  private readonly dirty = new Map<string, { key: string; snapshot: AssemblerSnapshot }>()
  private readonly written = new Map<string, string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private flushing = false

  constructor(store: SessionStore) {
    this.store = store
  }

  /** Starts the 2 s flush loop. */
  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => {
      void this.flush()
    }, WRITE_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  /** The dirty key changed for `sid` — it becomes a flush candidate. */
  markDirty(sid: string, snapshot: AssemblerSnapshot): void {
    this.dirty.set(sid, { key: dirtyKeyOf(snapshot), snapshot })
  }

  /** Writes only the sids whose dirty key changed since the last write (R16). */
  async flush(now: number = Date.now()): Promise<number> {
    if (this.flushing) return 0
    this.flushing = true
    try {
      let written = 0
      for (const [sid, entry] of [...this.dirty.entries()]) {
        if (this.written.get(sid) === entry.key) {
          this.dirty.delete(sid)
          continue
        }
        await this.store.put({ sid, updatedAt: now, snapshot: entry.snapshot })
        this.written.set(sid, entry.key)
        this.dirty.delete(sid)
        written += 1
      }
      return written
    } finally {
      this.flushing = false
    }
  }

  /** Restores every stored session, newest first (R16 hydration). */
  async hydrate(): Promise<SavedSession[]> {
    const sessions = await this.store.list()
    for (const session of sessions) {
      this.written.set(session.sid, dirtyKeyOf(session.snapshot))
    }
    return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** Completion / 重新接收: the record is gone and future writes re-arm. */
  async remove(sid: string): Promise<void> {
    this.dirty.delete(sid)
    this.written.delete(sid)
    await this.store.remove(sid)
  }
}

// ---------------------------------------------------------------------------
// The real IndexedDB adapter (browser only; a missing indexedDB keeps receive
// working and just loses refresh survival, as the previous generation did).
// ---------------------------------------------------------------------------

function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(request.error ?? new Error('indexedDB request failed'))
    }
  })
}

/** Opens `infinia.qrsync`; null when IndexedDB is unavailable. */
export async function openSessionStore(): Promise<SessionStore | null> {
  const factory: IDBFactory | undefined = (globalThis as { indexedDB?: IDBFactory | undefined }).indexedDB
  if (factory === undefined) return null
  let db: IDBDatabase
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = factory.open(DB_NAME, 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore(STORE_NAME, { keyPath: 'sid' })
      }
      open.onsuccess = () => {
        resolve(open.result)
      }
      open.onerror = () => {
        reject(open.error ?? new Error('indexedDB open failed'))
      }
    })
  } catch {
    return null
  }
  const run = async <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const transaction = db.transaction(STORE_NAME, mode)
    return requestAsPromise(body(transaction.objectStore(STORE_NAME)))
  }
  return {
    list: () => run<SavedSession[]>('readonly', (store) => store.getAll()),
    put: async (session) => {
      await run('readwrite', (store) => store.put(session))
    },
    remove: async (sid) => {
      await run('readwrite', (store) => store.delete(sid))
    },
  }
}
