import { useEffect, useRef, useState } from 'react'

import type { QrsyncAssembler } from '../protocol.js'
import { openSessionStore, SessionPersistence } from './persistence.js'

/**
 * Receive progress persistence (specs/qrsync R16): on mount the stored
 * sessions are hydrated back into the assembler and the flush loop starts;
 * `restored` is the number of sessions that came back, for the notice. The
 * returned ref holds the persistence while it is open — the feed marks dirty
 * sessions through it, and completion or 重新接收 removes them.
 */
export function useReceivePersistence(options: {
  assembler: () => QrsyncAssembler | null
  focus: (sid: string) => void
  refreshed: () => void
}): { persistenceRef: ReturnType<typeof useRef<SessionPersistence | null>>; restored: number | null } {
  const persistenceRef = useRef<SessionPersistence | null>(null)
  const [restored, setRestored] = useState<number | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    let cancelled = false
    let persistence: SessionPersistence | null = null
    const open = async (): Promise<void> => {
      const store = await openSessionStore()
      if (cancelled || store === null) return
      persistence = new SessionPersistence(store)
      persistenceRef.current = persistence
      const sessions = await persistence.hydrate()
      if (cancelled) return
      const assembler = optionsRef.current.assembler()
      if (assembler === null) return
      for (const session of sessions) assembler.hydrate(session.snapshot)
      if (sessions.length > 0) {
        optionsRef.current.focus(sessions[0]?.sid ?? '')
        optionsRef.current.refreshed()
      }
      setRestored(sessions.length)
      persistence.start()
    }
    void open()
    return () => {
      cancelled = true
      persistence?.stop()
      if (persistence !== null) void persistence.flush()
      persistenceRef.current = null
    }
  }, [])

  return { persistenceRef, restored }
}
