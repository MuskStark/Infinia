// The F6.1 startup verdict shared between the gate (which computes it, card
// F6.1) and the router (which acts on it): the gate is an out-of-router
// component in App, so its outcome reaches the route tree through this small
// module store instead of props. `pending` never redirects; `needs-setup`
// makes the root route's beforeLoad send every path except /setup to the
// first-run wizard; `ready` is the normal shell. Module-level so plain
// functions (beforeLoad has no hooks) can read and reset it in tests.
import { create } from 'zustand'

export type StartupVerdict = 'pending' | 'ready' | 'needs-setup'

interface StartupVerdictState {
  verdict: StartupVerdict
  setVerdict(verdict: StartupVerdict): void
}

export const useStartupVerdictStore = create<StartupVerdictState>((set) => ({
  verdict: 'pending',
  setVerdict: (verdict) => set({ verdict }),
}))

export function getStartupVerdict(): StartupVerdict {
  return useStartupVerdictStore.getState().verdict
}

export function setStartupVerdict(verdict: StartupVerdict): void {
  useStartupVerdictStore.getState().setVerdict(verdict)
}
