// Wall-clock timing for a streaming segment (card F2.3 "停止/完成后显示总
// 耗时"). The SessionView carries no timestamps, so components measure the
// span themselves: the clock starts when the segment first renders as
// streaming and freezes the moment streaming ends.
import { useEffect, useState } from 'react'

export interface ElapsedSeconds {
  /** Whole seconds elapsed; grows while streaming, frozen total afterwards. */
  seconds: number
  /**
   * The settled duration, or null while still streaming — and null forever
   * when the component mounted after the stream had already finished (a
   * reloaded session has no recorded start time to recover).
   */
  totalSeconds: number | null
}

/** Measures how long `streaming` has been (or was) continuously true. */
export function useElapsedSeconds(streaming: boolean): ElapsedSeconds {
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [endedAt, setEndedAt] = useState<number | null>(null)
  const [now, setNow] = useState<number>(() => Date.now())

  useEffect(() => {
    if (streaming && startedAt === null) {
      const start = Date.now()
      setStartedAt(start)
      setNow(start)
    }
    if (!streaming && startedAt !== null && endedAt === null) {
      setEndedAt(Date.now())
    }
  }, [streaming, startedAt, endedAt])

  useEffect(() => {
    if (!streaming) return
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 250)
    return () => {
      clearInterval(timer)
    }
  }, [streaming])

  if (startedAt === null) return { seconds: 0, totalSeconds: null }
  const end = endedAt ?? now
  return {
    seconds: Math.max(0, Math.round((end - startedAt) / 1000)),
    totalSeconds: endedAt === null ? null : Math.max(0, Math.round((endedAt - startedAt) / 1000)),
  }
}
