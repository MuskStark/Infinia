import { useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { actionable, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asSendStatus } from '../types.js'

const POLL_MS = 2000

export interface Delivery {
  sentCount: number
  totalCount: number
}

export interface DeliveryResult {
  text: string
  warn: boolean
}

export interface UseDeliveryOptions {
  bridge: BridgeClient
  dict: Dictionary
  /** The action labels for the R41 error lines. */
  sendAction: string
  cancelAction: string
}

/** The confirm/reject side of a prepared send (R35): confirm returns SENDING → poll
 * send_status every 2 s with a progress bar; the terminal state becomes the
 * 「已发送 X，失败 Y」 result, warning-toned when anything failed. Reject has no side
 * effects beyond the state change. */
export function useDelivery(options: UseDeliveryOptions): {
  busy: boolean
  delivery: Delivery | null
  result: DeliveryResult | null
  error: string | null
  setError(message: string | null): void
  confirm(confirmationId: string): Promise<void>
  reject(confirmationId: string): Promise<void>
  prepareBusy: boolean
  setPrepareBusy(busy: boolean): void
} {
  const { bridge, dict, sendAction, cancelAction } = options
  const [busy, setBusy] = useState(false)
  const [prepareBusy, setPrepareBusy] = useState(false)
  const [delivery, setDelivery] = useState<Delivery | null>(null)
  const [result, setResult] = useState<DeliveryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pollRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current)
    }
  }, [])

  const stopPolling = useCallback((): void => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const finishWith = useCallback(
    (status: { status: string; sentCount: number; totalCount: number; succeeded: number | null; failed: number | null }): void => {
      stopPolling()
      setDelivery(null)
      const sent = status.succeeded ?? status.sentCount
      const failed = status.failed ?? 0
      setResult({
        text: format(dict['compose.sendResult'], { sent, failed }),
        warn: failed > 0 || status.status === 'FAILED' || status.status === 'REJECTED' || status.status === 'EXPIRED',
      })
    },
    [dict, stopPolling],
  )

  const pollStatus = useCallback(
    async (confirmationId: string): Promise<void> => {
      const answer = await bridge.sendStatus(confirmationId)
      if (!answer.ok) return
      const status = asSendStatus(answer.data)
      if (status.status === 'SENDING') setDelivery({ sentCount: status.sentCount, totalCount: status.totalCount })
      else finishWith(status)
    },
    [bridge, finishWith],
  )

  const confirm = useCallback(
    async (confirmationId: string): Promise<void> => {
      setError(null)
      setBusy(true)
      const answer = await bridge.sendConfirm(confirmationId)
      setBusy(false)
      if (!answer.ok) {
        setError(actionable(dict, answer, sendAction))
        return
      }
      const status = asSendStatus(answer.data)
      if (status.status === 'SENDING') {
        setDelivery({ sentCount: status.sentCount, totalCount: status.totalCount })
        pollRef.current = window.setInterval(() => {
          void pollStatus(confirmationId)
        }, POLL_MS)
      } else {
        finishWith(status)
      }
    },
    [bridge, dict, finishWith, pollStatus, sendAction],
  )

  const reject = useCallback(
    async (confirmationId: string): Promise<void> => {
      setBusy(true)
      const answer = await bridge.sendReject(confirmationId)
      setBusy(false)
      if (!answer.ok) setError(actionable(dict, answer, cancelAction))
    },
    [bridge, cancelAction, dict],
  )

  return { busy, delivery, result, error, setError, confirm, reject, prepareBusy, setPrepareBusy }
}

export function DeliveryProgress({ delivery, dict }: { delivery: Delivery; dict: Dictionary }): ReactNode {
  return (
    <div>
      <p className="ml-alert ml-alert-info">{dict['compose.sending']}</p>
      <div className="ml-progress" role="progressbar" aria-valuenow={delivery.sentCount} aria-valuemin={0} aria-valuemax={delivery.totalCount}>
        <div className="ml-progress-fill" style={{ width: delivery.totalCount === 0 ? '0%' : `${Math.round((delivery.sentCount / delivery.totalCount) * 100)}%` }} />
      </div>
      <p className="ml-hint">{format(dict['compose.sendingProgress'], { sent: delivery.sentCount, total: delivery.totalCount })}</p>
    </div>
  )
}
