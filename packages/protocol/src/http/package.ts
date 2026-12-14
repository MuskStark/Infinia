import { z } from 'zod'

import { PackageAccessSchema, PermissionSchema } from './store.js'

/**
 * The plugin package contract shared by the installer in the app
 * (`packages/agent/src/packages`, specs/packages S-13) and the publisher
 * upload on the cloud (specs/store R21). The manifest grammar is S-21's
 * `plugin.json` verbatim (specs/cli「清单字段表」, rules V2–V8, V10–V12); S-13
 * added no field — permissions are derived from the content.
 */

/** Package id grammar (D-5, specs/cli V4). */
export const PLUGIN_ID_PATTERN = /^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/
/** MCP server name grammar inside a package (specs/cli V8). */
export const PACKAGE_SERVER_NAME_PATTERN = /^[a-z0-9-]{1,64}$/
/** SemVer, three segments (specs/cli V6). */
export const PACKAGE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/

export const PackageServerTransports = ['stdio', 'http', 'sse'] as const

export const PackageMcpServerEntrySchema = z.strictObject({
  name: z.string().regex(PACKAGE_SERVER_NAME_PATTERN),
  transport: z.enum(PackageServerTransports),
  /** stdio: a package-relative entry file. */
  command: z.string().min(1).optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  /** http / sse. */
  url: z.string().min(1).optional(),
})
export type PackageMcpServerEntry = z.infer<typeof PackageMcpServerEntrySchema>

export const PluginManifestSchema = z.strictObject({
  kind: z.literal('infinia-plugin'),
  specVersion: z.literal(1),
  id: z.string().regex(PLUGIN_ID_PATTERN),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(200),
  version: z.string().regex(PACKAGE_VERSION_PATTERN),
  mcpServers: z.array(PackageMcpServerEntrySchema).optional(),
  skills: z.array(z.strictObject({ path: z.string().min(1) })).optional(),
  /** Paid-access reservation (specs/packages R20); absent = free. */
  access: PackageAccessSchema.optional(),
})
export type PluginManifest = z.output<typeof PluginManifestSchema>

/** Why a package was refused (`PACKAGE_INVALID` → `details.reason`). */
export const PackageInvalidReasons = [
  'ARCHIVE',
  'TOO_LARGE',
  'MANIFEST',
  'PATH_ESCAPE',
  'ENTRY_SYMLINK',
  'ENTRY_ENCRYPTED',
  'ENTRY_METHOD',
  'ENTRY_MISSING',
  'SKILL_INVALID',
  'SKILL_ID_INVALID',
  'ENV_UNSUPPORTED',
  'SPEC_UNSUPPORTED',
] as const
export type PackageInvalidReason = (typeof PackageInvalidReasons)[number]

/** The result of reading a package's bytes without touching the disk (specs/packages「检视」). */
export const PackageInspectionSchema = z.strictObject({
  manifest: PluginManifestSchema,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
  permissions: z.array(PermissionSchema),
  servers: z.array(
    z.strictObject({
      /** The runtime server id (specs/packages R6). */
      id: z.string(),
      name: z.string(),
      transport: z.enum(PackageServerTransports),
    }),
  ),
  /** The runtime skill ids (specs/packages R7). */
  skills: z.array(z.string()),
})
export type PackageInspection = z.infer<typeof PackageInspectionSchema>

/**
 * The inspecting function of specs/packages (async: the SHA-256 is a port).
 * Refusal rejects with an error carrying `code: 'PACKAGE_INVALID'` and
 * `reason` (one of {@link PackageInvalidReasons}), plus `path` for the
 * entry-level reasons.
 */
export type PackageInspector = (bytes: Uint8Array) => Promise<PackageInspection>
