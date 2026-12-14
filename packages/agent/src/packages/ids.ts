/**
 * Runtime ids and derived permissions of a package (specs/packages R5–R7):
 * the slug, the 64-character-bounded server id with its SHA-256 fallback,
 * the skill-id concatenation and the fixed permission order.
 */
import type { Permission, PluginManifest, Sha256 } from '@infinia/v2-protocol'

export { SKILL_ID_PATTERN } from '../skills/frontmatter.js'

const ID_PREFIX = 'app.infinia.'
const PLAIN_SERVER_ID = /^pkg-[a-z0-9][a-z0-9-]{0,59}$/
const HASHED_SERVER_ID = /^pkg-[a-z0-9-]{52}-[0-9a-f]{6}$/

/** Package slug (R6): the id without its `app.infinia.` prefix, dots joined. */
export function packageSlug(packageId: string): string {
  const rest = packageId.startsWith(ID_PREFIX) ? packageId.slice(ID_PREFIX.length) : packageId
  return rest.replaceAll('.', '-')
}

/**
 * Runtime server id (R6): `pkg-<slug>-<server name>` when it fits in 64
 * characters, otherwise `pkg-` + the first 52 slug/name characters + `-` +
 * the first 6 hex digits of the SHA-256 over the full string (async: the
 * hash is a port; the fallback is 63 characters long).
 */
export async function packageServerId(packageId: string, serverName: string, sha256: Sha256): Promise<string> {
  const body = `${packageSlug(packageId)}-${serverName}`
  const full = `pkg-${body}`
  if (full.length <= 64) return full
  const digest = await sha256(new TextEncoder().encode(full))
  return `pkg-${body.slice(0, 52)}-${digest.slice(0, 6)}`
}

/** Runtime skill id (R7): slug + `-` + skill directory name, verbatim concat. */
export function packageSkillId(packageId: string, skillDir: string): string {
  return `${packageSlug(packageId)}-${skillDir}`
}

/** True when `id` has one of the two R6 shapes. */
export function isPackageServerId(id: string): boolean {
  return PLAIN_SERVER_ID.test(id) || HASHED_SERVER_ID.test(id)
}

/** Derived permissions (R5): fixed order `["exec","network"]`, content-derived. */
export function permissionsOf(manifest: PluginManifest): Permission[] {
  const servers = manifest.mcpServers ?? []
  const permissions: Permission[] = []
  if (servers.some((server) => server.transport === 'stdio')) permissions.push('exec')
  if (servers.some((server) => server.transport === 'http' || server.transport === 'sse')) permissions.push('network')
  return permissions
}
