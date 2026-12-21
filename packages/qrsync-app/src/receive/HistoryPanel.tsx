import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQrsyncBridge } from '../bridge/react.js'
import { historyOf } from '../bridge/client.js'
import type { HistoryItem } from '../types.js'
import { dictionary, errorMessage, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { Refresh } from '../ui/Icons.js'
import { onHistoryChanged } from './historySignal.js'

/** 传输历史 (digest §1, R10): the collapsible panel at the bottom of the
 *  receive tab — newest first, delete per row, refresh. The rows are written
 *  by the server only (`end {played}` / `save_commit`), never by the App. */

const HISTORY_LIMIT = 50

export function HistoryPanel(): ReactNode {
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<readonly HistoryItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    const result = await bridge.historyList({ limit: HISTORY_LIMIT })
    setLoading(false)
    if (!result.ok) {
      setError(errorMessage(dict, result.code))
      return
    }
    const page = historyOf(result.data)
    setItems(page.items)
    setTotal(page.total)
  }

  const remove = async (id: string): Promise<void> => {
    const result = await bridge.historyDelete({ id })
    if (!result.ok) {
      setError(errorMessage(dict, result.code))
      return
    }
    setItems((current) => current.filter((item) => item.id !== id))
    setTotal((current) => Math.max(0, current - 1))
  }

  // The count in the collapsed header is real from the start, and every
  // recorded send/receive reloads the rows (historySignal). The listener is
  // registered once; it always calls the latest `refresh` through the ref.
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    void refreshRef.current()
    return onHistoryChanged(() => void refreshRef.current())
  }, [])

  const toggle = (): void => {
    setOpen(!open)
  }

  return (
    <div className="qs-hist">
      <div className="qs-hist-head">
        <button type="button" className="qs-quiet" aria-expanded={open} onClick={toggle}>
          {open ? '▾' : '▸'} {format(dict['hist.title'], { n: total })}
        </button>
        {open ? (
          <button type="button" className="qs-quiet" onClick={() => void refresh()} disabled={loading}>
            <Refresh />
            {loading ? dict['hist.refreshing'] : dict['hist.refresh']}
          </button>
        ) : null}
      </div>
      {open ? (
        <div>
          {error !== null ? (
            <p className="qs-alert" role="alert">
              {error}
            </p>
          ) : null}
          {items.length === 0 && error === null ? <p className="qs-hint">{dict['hist.empty']}</p> : null}
          {items.map((item) => (
            <div key={item.id} className="qs-hist-row">
              <span className="qs-tag" aria-label={dict[item.direction === 'send' ? 'hist.send' : 'hist.receive']}>
                {dict[item.direction === 'send' ? 'hist.send' : 'hist.receive']}
              </span>
              <span className="qs-hist-name">{item.fileName}</span>
              {item.source !== undefined ? (
                <span className="qs-mut">{dict[item.source === 'screen' ? 'hist.screen' : 'hist.images']}</span>
              ) : null}
              <span className="qs-mut qs-lnum">{item.size}</span>
              <button type="button" className="qs-quiet" onClick={() => void remove(item.id)}>
                {dict['hist.delete']}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
