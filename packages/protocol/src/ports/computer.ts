/**
 * Computer port (specs/computer/SPEC.md, S-26): reads and operates the UI of
 * other apps on this computer. The agent core only depends on this interface —
 * the adapter wraps the upstream runtime and owns every platform detail.
 * The port forwards and normalizes; every product decision (permissions,
 * app resolution, stale element references) lives in the tool.
 */

/** What the operating system has granted to the runtime's helper. */
export interface ComputerPermission {
  /** Upstream id: `accessibility`, `screenRecording`, `remoteDesktop`. */
  id: string
  /** English display label, shown as-is in tool output. */
  label: string
  status: 'granted' | 'denied' | 'unknown'
}

/** Platform and authorization state; reading it never starts the runtime. */
export interface ComputerStatus {
  platform: 'mac' | 'windows' | 'linux' | 'unsupported'
  /** Present only for `unsupported` (English, e.g. the macOS minimum version). */
  reason?: string
  permissions: ComputerPermission[]
  /** Names of the capabilities the runtime can serve right now. */
  capabilities: string[]
}

/** One row of `listApps`. */
export interface ComputerApp {
  id: string
  name: string
  bundleId?: string
}

/** The control context the tool keeps for one app. */
export interface ComputerAppSession {
  sessionId: string
  app: ComputerApp
}

/** The accessibility tree of one observation, as the runtime rendered it. */
export interface ComputerTree {
  /** Line prefixes are element ids the model quotes back in actions. */
  text: string
  truncated: string[]
}

/** A window screenshot, already downscaled and JPEG-encoded by the adapter (R11). */
export interface ComputerImage {
  mediaType: 'image/jpeg'
  width: number
  height: number
  contentBase64: string
}

export interface ComputerObservation {
  snapshotId: string
  window: { id: string; title: string }
  /** Absent when the tree was not requested or is unavailable. */
  tree?: ComputerTree
  /** Absent when the screenshot was not requested or is unavailable (R11). */
  image?: ComputerImage
}

export type ComputerAction =
  | { kind: 'click'; element?: string; x?: number; y?: number; button?: 'left' | 'middle' | 'right'; count?: number }
  | { kind: 'press-key'; key: string }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; direction: 'up' | 'down' | 'left' | 'right'; pages: number; element?: string }
  | { kind: 'drag'; from: { x: number; y: number }; to: { x: number; y: number } }
  | { kind: 'set-value'; element: string; value: string }
  | { kind: 'perform'; element: string; action: string }

/**
 * Whether an action may have reached the app. A failed action with
 * `possible` or `applied` must not be retried blindly.
 */
export type ComputerEffect = 'none' | 'possible' | 'applied'

export type ComputerActionResult =
  | { status: 'completed'; effect: ComputerEffect; observation?: ComputerObservation }
  | { status: 'failed'; code: string; message: string; effect: ComputerEffect }

export interface ComputerPort {
  /** Platform and OS permission state; starts the runtime only on a supported platform, never fails. */
  status(): Promise<ComputerStatus>
  /** Opens the OS permission flow and waits for the user; answers the state afterwards. */
  requestAccess(signal: AbortSignal): Promise<ComputerStatus>
  listApps(signal: AbortSignal): Promise<ComputerApp[]>
  /** Opens the control context of an app, reusing an existing one. */
  open(appId: string, signal: AbortSignal): Promise<ComputerAppSession>
  observe(
    sessionId: string,
    options: { tree: boolean; screenshot: boolean },
    signal: AbortSignal,
  ): Promise<ComputerObservation>
  /**
   * Performs one action against the app's latest snapshot. The adapter never
   * asks for global input and never activates the app (R9). A failure the
   * runtime reports structurally is returned; transport faults reject with an
   * `Error` carrying the upstream `code` when there is one.
   */
  act(
    sessionId: string,
    snapshotId: string,
    action: ComputerAction,
    signal: AbortSignal,
  ): Promise<ComputerActionResult>
  /** Ends the control context; element references become invalid. */
  stop(sessionId: string, signal: AbortSignal): Promise<void>
}
