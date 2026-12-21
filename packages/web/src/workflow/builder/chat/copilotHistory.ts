/*
 * The AI co-author panel's persisted conversation (workflow builder chat):
 * every workflow's stored turns live under ONE localStorage key
 * (`infinia.workflow.copilot`) as `{ [workflowId]: StoredTurn[] }`, so the
 * panel's chat survives a page reload per workflow. Key insertion order in
 * that object is the recency order — a write deletes the workflow's entry
 * and re-inserts it last, and once more than COPILOT_WORKFLOWS_LIMIT
 * workflows are stored the least recently written entry (the first key) is
 * dropped; only the last COPILOT_TURNS_LIMIT turns are kept per workflow.
 * Everything is defensive because this reads real user data: invalid JSON,
 * wrong shapes and throwing storage are all swallowed (reads yield [], bad
 * items are dropped, writes return normally), and an entry is only shown
 * when every one of its items matches StoredTurn. Tool rows and edit
 * receipts are not persisted — text turns only. Pure persistence: the
 * caller owns when to read or write; nothing here touches the DOM.
 */

/** One stored conversation turn (text only: tool rows and edit receipts are not persisted). */
export interface StoredTurn {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

/** Most recent turns kept per workflow (user + assistant entries together). */
export const COPILOT_TURNS_LIMIT = 40
/** Most recent workflows kept in the store; the least recently written one is dropped. */
export const COPILOT_WORKFLOWS_LIMIT = 30
/** The single localStorage key holding every workflow's conversation. */
export const COPILOT_STORAGE_KEY = 'infinia.workflow.copilot'

/** The store object as parsed from the raw value. */
type Store = Record<string, unknown>

/** True when the value is exactly a StoredTurn (unknown extra fields allowed). */
function isStoredTurn(item: unknown): item is StoredTurn {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return false
  const record = item as Store
  return (record.role === 'user' || record.role === 'assistant') && typeof record.text === 'string'
}

/** The store parsed out of the raw value; undefined unless it is a JSON object. */
function parseStore(raw: string | null): Store | undefined {
  if (raw === null || raw === '') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed as Store
  } catch {
    return undefined
  }
}

/**
 * The turns of one entry: [] unless EVERY item is a StoredTurn (one bad item
 * poisons the whole entry), then only the last COPILOT_TURNS_LIMIT, as plain
 * copies in stored order.
 */
function readTurns(value: unknown): StoredTurn[] {
  if (!Array.isArray(value)) return []
  const turns: StoredTurn[] = []
  for (const item of value) {
    if (!isStoredTurn(item)) return []
    turns.push({ role: item.role, text: item.text })
  }
  return turns.slice(-COPILOT_TURNS_LIMIT)
}

/** The given turns reduced to clean {role, text} copies; malformed items dropped. */
function sanitizeTurns(turns: readonly StoredTurn[]): StoredTurn[] {
  const clean: StoredTurn[] = []
  for (const turn of turns) {
    if (isStoredTurn(turn)) clean.push({ role: turn.role, text: turn.text })
  }
  return clean
}

/** Every workflow's conversation, tolerant of anything corrupt. */
export function readCopilotHistory(storage: Pick<Storage, 'getItem'>, workflowId: string): StoredTurn[] {
  try {
    const store = parseStore(storage.getItem(COPILOT_STORAGE_KEY))
    if (store === undefined) return []
    return readTurns(store[workflowId])
  } catch {
    // Storage unavailable (private mode etc.): the panel starts empty.
    return []
  }
}

export function writeCopilotHistory(
  storage: Pick<Storage, 'setItem'>,
  workflowId: string,
  turns: readonly StoredTurn[],
): void {
  try {
    // The store is one shared JSON object, so a write reads it, rebuilds it
    // and writes it back. The signature advertises setItem — the headline
    // capability — but every caller passes a real Storage (or the test
    // stub) that has every method; anything that throws below is swallowed.
    const full = storage as Storage
    const existing = parseStore(full.getItem(COPILOT_STORAGE_KEY))
    // Work on a copy so the other entries keep both their data (unknown
    // shapes under other workflow ids are preserved verbatim — a corrupt
    // entry elsewhere never breaks this write) and their order; deleting
    // first means re-insertion below puts this workflow last.
    const others: Store = existing === undefined ? {} : { ...existing }
    delete others[workflowId]
    const clean = sanitizeTurns(turns).slice(-COPILOT_TURNS_LIMIT)
    if (clean.length === 0) {
      // An empty write is a clear: drop the entry, and the whole key when
      // the object is now empty.
      if (Object.keys(others).length === 0) full.removeItem(COPILOT_STORAGE_KEY)
      else full.setItem(COPILOT_STORAGE_KEY, JSON.stringify(others))
      return
    }
    const next: Store = { ...others, [workflowId]: clean }
    // Prune from the front: the first key is the least recently written.
    const overflow = Object.keys(next).length - COPILOT_WORKFLOWS_LIMIT
    for (const key of Object.keys(next).slice(0, Math.max(overflow, 0))) delete next[key]
    full.setItem(COPILOT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // QuotaExceededError / SecurityError: storage is full or disabled and
    // the conversation just stays session-local; the call returns normally.
  }
}

export function clearCopilotHistory(storage: Pick<Storage, 'removeItem'>, workflowId: string): void {
  try {
    // Same as the write path: removing one entry means reading the shared
    // object and writing back what is left (see the note there). Unknown
    // workflow, a missing key or an unreadable value all leave the store
    // exactly as it was.
    const full = storage as Storage
    const store = parseStore(full.getItem(COPILOT_STORAGE_KEY))
    if (store === undefined || !(workflowId in store)) return
    delete store[workflowId]
    if (Object.keys(store).length === 0) full.removeItem(COPILOT_STORAGE_KEY)
    else full.setItem(COPILOT_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Storage unavailable or unreadable: the store is left untouched.
  }
}
