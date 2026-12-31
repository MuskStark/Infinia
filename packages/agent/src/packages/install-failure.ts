/**
 * The persistent record of an install left in a failed, partially completed
 * state (specs/packages R12, 〔2026-12-30 补 · 安全审查〕): when the rollback's
 * file steps fail, the bytes, MCP records and ledger stay as the failed
 * install wrote them — and an in-memory error dies with the process. A marker
 * at `packages/.failed-<packageId>.json` preserves the state across restarts,
 * so `cleanupLeftovers` can report it and protect the leftover `.old-*`
 * directory — the only copy of the previous version — instead of silently
 * deleting it. A successful install or uninstall of the same package clears
 * the marker: the state is resolved.
 */
import type { FsPort } from '@infinia/v2-protocol'

import { PackageError } from './errors.js'

const PACKAGES_DIR = 'packages'
const MARKER_PREFIX = '.failed-'
const MARKER_SUFFIX = '.json'

/** The failed/partial state one marker file preserves. */
export interface FailedInstallState {
  packageId: string
  /** The install directory that may still hold the failed install's bytes. */
  installDir: string
  /** The parked previous version, when one was parked; `null` otherwise. */
  oldDir: string | null
  /** The file step that failed: removing the new bytes or restoring the old. */
  step: 'remove-new' | 'restore-old'
  /** When the failure was recorded (ISO-8601). */
  at: string
}

/** The marker's path, relative to the data dir. */
export function failedMarkerPath(packageId: string): string {
  return `${PACKAGES_DIR}/${MARKER_PREFIX}${packageId}${MARKER_SUFFIX}`
}

/** Writes the marker. Throws when the fs refuses; the caller warns only. */
export async function recordFailedInstall(fs: FsPort, dataDir: string, state: FailedInstallState): Promise<void> {
  await fs.writeFile(dataDir, failedMarkerPath(state.packageId), JSON.stringify(state))
}

/** Removes the marker of one package; a missing marker is not an error. */
export async function clearFailedInstall(fs: FsPort, dataDir: string, packageId: string): Promise<void> {
  const path = failedMarkerPath(packageId)
  if ((await fs.stat(dataDir, path)) === null) return
  await fs.remove(dataDir, path)
}

export interface FailedInstallMarkers {
  /** Well-formed markers, keyed by the package id in the file name. */
  readonly states: ReadonlyMap<string, FailedInstallState>
  /** Marker files that exist but do not parse into a `FailedInstallState`. */
  readonly unparsable: readonly string[]
}

function parseMarker(name: string, raw: string): FailedInstallState | null {
  if (!name.startsWith(MARKER_PREFIX) || !name.endsWith(MARKER_SUFFIX)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const state = parsed as Partial<Record<keyof FailedInstallState, unknown>>
  if (
    typeof state.installDir !== 'string' ||
    (typeof state.oldDir !== 'string' && state.oldDir !== null) ||
    (state.step !== 'remove-new' && state.step !== 'restore-old') ||
    typeof state.at !== 'string'
  ) {
    return null
  }
  return {
    packageId: name.slice(MARKER_PREFIX.length, name.length - MARKER_SUFFIX.length),
    installDir: state.installDir,
    oldDir: state.oldDir,
    step: state.step,
    at: state.at,
  }
}

/** Reads every marker under `packages/`; malformed ones are reported, never used. */
export async function readFailedInstalls(fs: FsPort, dataDir: string): Promise<FailedInstallMarkers> {
  if ((await fs.stat(dataDir, PACKAGES_DIR)) === null) return { states: new Map(), unparsable: [] }
  const states = new Map<string, FailedInstallState>()
  const unparsable: string[] = []
  for (const entry of await fs.listDir(dataDir, PACKAGES_DIR)) {
    if (!entry.name.startsWith(MARKER_PREFIX) || !entry.name.endsWith(MARKER_SUFFIX)) continue
    const file = await fs.readFile(dataDir, `${PACKAGES_DIR}/${entry.name}`)
    const state = parseMarker(entry.name, file.content)
    if (state === null) unparsable.push(entry.name)
    else states.set(state.packageId, state)
  }
  return { states, unparsable }
}

/**
 * The coded error (R12) a rollback whose file steps did not complete must
 * surface: the install is in a failed, partially completed state and needs
 * attention; the message names the leftover directories.
 */
export function incompleteInstallError(failure: FailedInstallState, cause: unknown): PackageError {
  const step = failure.step === 'remove-new' ? 'remove the new install directory' : 'restore the previous version'
  const detail =
    failure.oldDir !== null
      ? `the previous version survives only at '${failure.oldDir}' — recover it before any cleanup deletes it`
      : 'no previous version was installed'
  return new PackageError(
    'PACKAGE_INSTALL_INCOMPLETE',
    `package install of '${failure.packageId}' is in a failed, partially completed state and needs attention: the rollback could not ${step}, so install directory '${failure.installDir}' and its MCP records stay as the failed install wrote them; ${detail}`,
    undefined,
    undefined,
    { cause },
  )
}
