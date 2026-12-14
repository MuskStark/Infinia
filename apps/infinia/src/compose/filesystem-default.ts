/*
 * The filesystem MCP server's default directory (specs/mcp R36, card R9.8;
 * user decision 2026-12-12).
 *
 * The official filesystem server cannot operate without allowed
 * directories: it starts, prints a usage error and never answers
 * `tools/list`. A record that names it and gives no directory is launched
 * with this one appended. Where it lives depends on how the host runs:
 *
 *   - a source checkout (development): `<repo>/.infinia` — the per-project
 *     Infinia directory the permission rules and the project skills already
 *     use (git-ignored in this repository);
 *   - a packaged build (production): `~/.infinia/infiniaProject`.
 *
 * Like `defaultWebDir`, this module locates the repository through its own
 * place in the tree (compose → src|dist → infinia → apps → root); a source
 * checkout is recognised by `apps/infinia/src` being there, which the
 * packaged host never carries (it ships `dist` only). The directory is
 * created on first use, so a user without such a server never gets one.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Logger } from '@infinia/v2-protocol'

export interface FilesystemDefaultDirectorySource {
  /** This module's URL (`import.meta.url`); tests pass a made-up one. */
  moduleUrl: string
  /** The user's home directory (`os.homedir()`). */
  home: string
}

/** R36: where the default directory lives for this host — a pure path, nothing is created. */
export function filesystemDefaultDirectoryPath(source: FilesystemDefaultDirectorySource): string {
  const repositoryRoot = fileURLToPath(new URL('../../../../', source.moduleUrl))
  const isSourceCheckout = existsSync(join(repositoryRoot, 'apps', 'infinia', 'src'))
  return isSourceCheckout ? join(repositoryRoot, '.infinia') : join(source.home, '.infinia', 'infiniaProject')
}

/**
 * R36: the provider the MCP service asks when a filesystem server names no
 * directory. Each call makes sure the directory exists; when it cannot be
 * created the answer is `null` and the server launches as written.
 */
export function createFilesystemDefaultDirectory(
  source: FilesystemDefaultDirectorySource & { logger: Logger },
): () => string | null {
  return () => {
    const directory = filesystemDefaultDirectoryPath(source)
    try {
      mkdirSync(directory, { recursive: true })
      return directory
    } catch (error) {
      source.logger.warn('filesystem default directory could not be created', {
        scope: 'mcp',
        directory,
        error: error instanceof Error ? error.message : String(error),
      })
      return null
    }
  }
}

/** The real binding: this module's own place in the tree and the user's home directory. */
export function hostFilesystemDefaultDirectory(logger: Logger): () => string | null {
  return createFilesystemDefaultDirectory({ moduleUrl: import.meta.url, home: homedir(), logger })
}
