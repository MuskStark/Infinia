import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Build metadata readers (moved out of `compose.ts` to keep that file under
 * the size cap): the app version from `apps/infinia/package.json` as
 * `GET /api/v1/health` reports it and the MCP handshake declares it.
 */

interface AppPackageInfo {
  version?: string
}

/** The app version from `apps/infinia/package.json`, for `GET /api/v1/health`. */
export function readVersion(): string {
  const packagePath = fileURLToPath(new URL('../../package.json', import.meta.url))
  const parsed = JSON.parse(readFileSync(packagePath, 'utf8')) as AppPackageInfo
  return parsed.version ?? '0.0.0'
}
