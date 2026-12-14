// The one-shot launch-decision gate (specs/web/SPEC.md R142 〔2026-12-13 补 ·
// 代码审查〕): while the §9.4 decision is still in flight on the root
// landing, the home route's empty-session bootstrap
// (chat/session/useNewSession.ts) must hold off — otherwise it reuses or
// mints an empty session before the 'reopen' navigation lands, and every
// launch leaves a stray empty topic behind. The gate is armed only by the
// shell's boot decision on `/` (a deep link consumes the decision without
// arming); ChatPage mounts without the shell in bare previews, where the
// gate never arms and the bootstrap proceeds exactly as before.
//
// The gate also snapshots the stored last-session path when it arms: the
// boot effect runs before the shell's remember effect (hook declaration
// order), so the snapshot is taken before the first render's "not on a
// session route" clear can wipe the record.
import { lastSessionPath } from './lastSessionPath.js'

/** `decided`: the boot decision has resolved (the gate may still be shut). */
const gate = { armed: false, open: false, decided: false, bootPath: null as string | null }

const listeners = new Set<() => void>()

/** True while the launch decision is pending and the bootstrap must wait. */
export function launchGateBlocksBootstrap(): boolean {
  return gate.armed && !gate.open
}

export function subscribeLaunchGate(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Arms the gate at the start of the root-landing decision and snapshots. */
export function armLaunchGate(): void {
  gate.armed = true
  gate.open = false
  gate.decided = false
  gate.bootPath = lastSessionPath()
}

/** The stored last-session path as of the arm (before the boot clears it). */
export function launchGateBootPath(): string | null {
  return gate.bootPath
}

/** Resolves the decision: the bootstrap may run. */
export function openLaunchGate(): void {
  gate.decided = true
  gate.open = true
  for (const listener of listeners) listener()
}

/**
 * Resolves the decision of a 'reopen' launch, where the gate stays shut so
 * the root landing does not bootstrap on the way to the reopened session.
 * That hold is for the landing only: the next time the user comes to `/`
 * inside the app (返回 from the settings, a new session), the shell calls
 * {@link openLaunchGateOnceDecided} and the home page bootstraps normally.
 */
export function finishLaunchDecision(): void {
  gate.decided = true
}

/** Opens the gate when the decision has resolved and it is still shut. */
export function openLaunchGateOnceDecided(): void {
  if (gate.armed && gate.decided && !gate.open) openLaunchGate()
}

/** Test isolation. */
export function resetLaunchGateForTests(): void {
  gate.armed = false
  gate.open = false
  gate.decided = false
  gate.bootPath = null
}
