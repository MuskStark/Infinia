import { fileURLToPath } from 'node:url'

/**
 * The directory the shipped builtin skills sit in
 * (`authoring-mcp-plugins/`, `computer-use/`, `infinia-features/`; spec S-08 R1①). Resolving
 * beside this file keeps the source tree the single home of the markdown —
 * the composition root carries the directory to the runtime location (same
 * asset-carrying problem as the model catalog, plan §9.4 todo 5) and passes
 * its path as the `SkillService` `builtinRoot`, which accepts any string.
 */

const here = new URL('.', import.meta.url)

/** Filesystem path of the shipped builtin skills directory. */
export function builtinSkillsRoot(): string {
  return fileURLToPath(here)
}
