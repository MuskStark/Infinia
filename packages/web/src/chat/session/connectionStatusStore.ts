// App-wide SSE connection status 〔2026-12-13 补 · 代码审查〕: the client's
// reconnecting pump reports 'connecting' / 'open' / 'reconnecting' / 'closed'
// through ReconnectHooks.onStateChange — the web app never read it, so a
// dropped connection left a streaming message stuck mid-sentence with no
// hint. One tiny observable store bridges the pump (stream.tsx's
// sseEventStream passes the hook) to the live banner (ConnectionBanner).
// 'open' is the resting default: a fake pump (tests, previews) without
// state reporting reads as connected.
import { create } from 'zustand'
import type { ConnectionState } from '@infinia/v2-client'

interface ConnectionStatusStore {
  state: ConnectionState
  set(state: ConnectionState): void
}

export const useConnectionStatusStore = create<ConnectionStatusStore>()((set) => ({
  state: 'open',
  set: (state) => {
    set({ state })
  },
}))

/** Test isolation: back to the connected resting state. */
export function resetConnectionStatusForTests(): void {
  useConnectionStatusStore.setState({ state: 'open' })
}
