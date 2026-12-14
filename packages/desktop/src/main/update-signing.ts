import { execFile } from 'node:child_process'

// macOS code-signing probe (specs/desktop 〔2026-12-13 补 · 发布卡〕): the
// capability check behind the honest unsigned rule. Squirrel.Mac cannot
// complete an auto-install for an unsigned build, so the updater must know
// whether THIS build is signed before it starts one. The probe runs
// `codesign --verify --strict` against the running .app bundle: exit 0 means
// signed and intact, anything else (including "code object is not signed at
// all") means unsigned. Injectable runner keeps the logic Electron-free.

export interface SigningProbeEnv {
  /** `process.platform` in the entry. */
  platform: NodeJS.Platform
  /** `process.execPath` in the entry. */
  execPath: string
  /** Injectable command runner (tests); `execFile` by default. */
  run?: (file: string, args: readonly string[]) => Promise<{ code: number }>
}

/**
 * The .app bundle root for a macOS app executable:
 * `/Applications/Infinia.app/Contents/MacOS/Infinia` → `/Applications/Infinia.app`.
 * `null` when the path does not name a bundle (a dev build running plain
 * `electron`).
 */
export function macAppBundlePath(execPath: string): string | null {
  const marker = '/Contents/MacOS/'
  const index = execPath.lastIndexOf(marker)
  if (index < 0) return null
  const bundle = execPath.slice(0, index)
  return bundle.endsWith('.app') ? bundle : null
}

/**
 * True when the running macOS build carries a valid code signature. Every
 * failure mode — unsigned, invalid signature, probe error, non-macOS —
 * answers `false`: the honest default is "cannot auto-install".
 */
export async function darwinBuildIsSigned(env: SigningProbeEnv): Promise<boolean> {
  if (env.platform !== 'darwin') return false
  const bundle = macAppBundlePath(env.execPath)
  if (bundle === null) return false
  const run = env.run ?? ((file: string, args: readonly string[]) =>
    new Promise<{ code: number }>((resolve) => {
      execFile(file, [...args], (error) => {
        resolve({ code: error === null ? 0 : (typeof error.code === 'number' ? error.code : 1) })
      })
    }))
  try {
    const result = await run('/usr/bin/codesign', ['--verify', '--strict', bundle])
    return result.code === 0
  } catch {
    return false
  }
}
