/*
 * Launch configuration of a stored MCP server record (specs/mcp R18, R36;
 * card R9.8; specs/packages R10 via the 2026-12-12 revision, card R10.3).
 * The record is never mutated here — what the user wrote stays in the
 * store; only the command line handed to the runtime changes.
 */
import { isPackageServerId } from '../packages/ids.js'
import type { StoredMcpServer } from './service.js'
import type { McpConnectionConfig } from './types.js'

/** The two official filesystem servers (npm and Python); a `@version` suffix also counts. */
export const FILESYSTEM_SERVER_PACKAGES: readonly string[] = [
  '@modelcontextprotocol/server-filesystem',
  'mcp-server-filesystem',
]

const isFilesystemPackage = (token: string): boolean =>
  FILESYSTEM_SERVER_PACKAGES.some((name) => token === name || token.startsWith(`${name}@`))

/**
 * R36: the command line names an official filesystem server and passes no
 * directory — nothing follows the package name that does not start with `-`.
 * That server cannot operate without allowed directories: it starts, prints
 * a usage error and never answers `tools/list`. Conservative by design — an
 * option value such as `--transport stdio` reads as a directory, and the
 * record is then left alone.
 */
export function needsFilesystemDirectory(command: string | undefined, args: readonly string[]): boolean {
  const tokens = [...(command === undefined ? [] : [command]), ...args]
  const index = tokens.findIndex(isFilesystemPackage)
  if (index < 0) return false
  return tokens.slice(index + 1).every((token) => token.startsWith('-'))
}

/** http(s) URL check for the R18 `url` field. */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** Entry files the host's Node runs (specs/packages R10); other entries exec directly. */
const SCRIPT_ENTRY = /\.(?:mjs|js|cjs)$/

/**
 * R18: the launch configuration of a stored record. R36: a stdio filesystem
 * server that names no directory gets `filesystemDirectory` appended;
 * `null` (the host provides no default) leaves every record as written.
 * R10 (〔2026-12-12 修订〕, card R10.3): a package server (R6-shaped id)
 * whose entry is a `.mjs` / `.js` / `.cjs` file runs through the host's
 * Node — command = the executable, args = the entry path plus the manifest
 * args. Without a usable executable (absent, `null`, empty) such a record
 * launches as written, and the runtime reports the launch failure.
 */
export function configOf(
  stored: StoredMcpServer,
  filesystemDirectory: string | null,
  nodeExecutable?: string | null,
): McpConnectionConfig {
  const node = nodeExecutable ?? ''
  if (
    node !== '' &&
    stored.transport === 'stdio' &&
    stored.command !== undefined &&
    SCRIPT_ENTRY.test(stored.command) &&
    isPackageServerId(stored.id)
  ) {
    return { transport: 'stdio', command: node, args: [stored.command, ...(stored.args ?? [])] }
  }
  const config: McpConnectionConfig = { transport: stored.transport }
  if (stored.command !== undefined) config.command = stored.command
  if (
    stored.transport === 'stdio' &&
    filesystemDirectory !== null &&
    needsFilesystemDirectory(stored.command, stored.args ?? [])
  ) {
    config.args = [...(stored.args ?? []), filesystemDirectory]
  } else if (stored.args !== undefined) {
    config.args = [...stored.args]
  }
  if (stored.url !== undefined) config.url = stored.url
  if (stored.headers !== undefined) config.headers = { ...stored.headers }
  return config
}
