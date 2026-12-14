import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse, resolve, sep } from 'node:path'

import { readManifest } from './plugin-manifest.js'
import { CliRuntimeError, CliUsageError, parseCommandArgs } from './serve.js'
import type { CliIo } from './serve.js'
import { hasErrors, printDiagnostics, validatePlugin } from './validate.js'

/**
 * `infinia build <dir>` (card R4.1, spec specs/cli/SPEC.md R8, examples
 * E11/E12): run the exact validate implementation first, then copy the
 * manifest plus its *declared* resources (each `skills[].path` directory and
 * each stdio entry file) into the normalized `dist/` — cleared first when it
 * already exists. IO failures exit 2; a failed validation propagates its
 * diagnostics and exit code 1 without creating dist.
 */

/**
 * Whether clearing `out` would remove the plugin at `dir` or more than the
 * build ever owns: `out` is `dir` itself, a directory above `dir`, the home
 * directory or a filesystem root.
 */
function outWouldRemovePlugin(dir: string, out: string): boolean {
  const plugin = resolve(dir)
  const target = resolve(out)
  if (target === plugin) return true
  if (target === parse(target).root || target === resolve(homedir())) return true
  return plugin.startsWith(target.endsWith(sep) ? target : `${target}${sep}`)
}

/** Outcome of {@link buildNormalized}: clean validation or its diagnostics. */
export type BuildResult =
  | { validated: false }
  | { validated: true; files: string[]; id: string; version: string }

/** Lists every regular file under `root` as paths relative to `root`. */
export function listFiles(root: string): string[] {
  const files: string[] = []
  const walk = (relative: string): void => {
    const full = join(root, relative)
    if (statSync(full).isFile()) {
      if (relative !== '') files.push(relative)
      return
    }
    for (const name of readdirSync(full)) {
      walk(relative === '' ? name : `${relative}/${name}`)
    }
  }
  walk('')
  return files.sort()
}

/**
 * Validates `dir` and, when clean, writes the normalized directory to `out`
 * (cleared first). Diagnostics always go to stdout when a validation fails;
 * the copied-file listing is printed when `printFiles` is set (build prints,
 * package stays quiet per the spec's output table). Throws CliRuntimeError
 * on filesystem failures (exit 2).
 */
export function buildNormalized(dir: string, out: string, printFiles: boolean, io: CliIo): BuildResult {
  const diagnostics = validatePlugin(dir)
  if (hasErrors(diagnostics)) {
    printDiagnostics(diagnostics, io)
    return { validated: false }
  }
  const manifest = readManifest(dir)
  // The out directory is cleared below. A mistyped `--out` that is the
  // plugin itself, a directory above it, the home directory or a filesystem
  // root would be emptied by that clear: refuse before anything is removed.
  if (outWouldRemovePlugin(dir, out)) {
    throw new CliUsageError(
      `--out must not be the plugin directory, a directory above it, the home directory or a filesystem root (got ${JSON.stringify(resolve(out))})`,
    )
  }
  try {
    // R8: an existing dist is cleared before anything is written.
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    const copied: string[] = ['plugin.json']
    copyFileSync(join(dir, 'plugin.json'), join(out, 'plugin.json'))
    for (const skill of manifest.skills ?? []) {
      const source = join(dir, skill.path)
      if (existsSync(source)) {
        cpSync(source, join(out, skill.path), { recursive: true })
        copied.push(...listFiles(source).map((relative) => `${skill.path}/${relative}`))
      }
    }
    for (const server of manifest.mcpServers ?? []) {
      if (server.transport !== 'stdio' || server.command === undefined) continue
      const source = join(dir, server.command)
      if (existsSync(source)) {
        mkdirSync(dirname(join(out, server.command)), { recursive: true })
        copyFileSync(source, join(out, server.command))
        copied.push(server.command)
      }
    }
    const files = copied.sort()
    if (printFiles) {
      for (const relative of files) {
        io.out(join(out, relative))
      }
    }
    return { validated: true, files, id: manifest.id, version: manifest.version }
  } catch (error) {
    throw new CliRuntimeError(`build failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The `infinia build <dir> [--out <dir>]` command. Returns the exit code. */
export async function runBuild(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCommandArgs(argv, { out: { type: 'string' } }, 'build')
  const dir = parsed.positionals[0]
  if (dir === undefined || dir === '') {
    throw new CliUsageError('build takes exactly one <dir> directory argument')
  }
  if (parsed.positionals.length > 1) {
    throw new CliUsageError('too many positional arguments')
  }
  const out = typeof parsed.values['out'] === 'string' ? parsed.values['out'] : join(dir, 'dist')
  // E12: a failed validation propagates its diagnostics and exit code 1.
  return buildNormalized(dir, out, true, io).validated ? 0 : 1
}
