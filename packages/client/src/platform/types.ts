/// <reference lib="dom" />

// Platform interface — the seam between the web app and its host (frontend plan
// §2.4, card F0.6). The desktop shell implements it in preload; the browser gets
// a degraded implementation. Components call Platform, never window.* desktop
// objects directly. All methods are async so both hosts share one call shape.

export interface PickFilesOptions {
  multiple: boolean
  /** MIME types or extensions for the picker filter, e.g. `image/png`. */
  accept?: string[]
}

export interface PickFilePathOptions {
  /** MIME types or extensions for the picker filter, e.g. `image/png` or `.xlsx`. */
  accept?: string[]
}

export interface WindowControls {
  minimize(): Promise<void>
  maximize(): Promise<void>
  close(): Promise<void>
}

export interface UpdateCheckResult {
  available: boolean
  version?: string
}

export interface PlatformCapabilities {
  desktop: boolean
  systemNotifications: boolean
  updates: boolean
}

export interface Platform {
  /** Opens a native file picker and resolves with the chosen files. */
  pickFiles(opts: PickFilesOptions): Promise<File[]>
  /** Absolute path of a chosen directory, or null when unavailable (browser). */
  pickDirectory(): Promise<string | null>
  /**
   * Absolute path of one file the user chooses in a native picker, or null
   * when the picker is unavailable (browser) or was cancelled. Reads nothing:
   * the caller gets a path string, never the file's bytes.
   */
  pickFilePath(opts?: PickFilePathOptions): Promise<string | null>
  /** Opens a URL outside the app; only http/https is accepted. */
  openExternal(url: string): Promise<void>
  /** Shows a local file in its containing folder; false when unavailable. */
  revealInFolder(path: string): Promise<boolean>
  /** Writes a PNG image to the system clipboard. */
  copyImageToClipboard(blob: Blob): Promise<void>
  /** Writes plain text to the system clipboard; rejects with an English
   * developer message when the host cannot (frontend gap list #7). */
  copyText(text: string): Promise<void>
  /** Sends a system notification; degrades to a no-op without permission. */
  notify(title: string, body?: string): Promise<void>
  /** Window minimize/maximize/close controls; no-ops in the browser. */
  windowControls(): WindowControls
  /** Restarts the local backend process; no-op in the browser. */
  restartBackend(): Promise<void>
  /** Checks the update channel. */
  checkForUpdate(): Promise<UpdateCheckResult>
  /** Reports which capabilities this host actually provides. */
  capabilities(): PlatformCapabilities
}
