import { z } from 'zod'

import type { JsonValue, McpToolResult } from '@infinia/v2-protocol'

import type { Capability } from '../permission/index.js'
import type { Tool, ToolResult } from '../tools/index.js'
import { isPlainJsonObject } from '../tools/index.js'
import type { McpRuntimePort, McpToolAnnotations, McpToolListing, McpToolUi } from './types.js'

/**
 * Tool projection (S-07 R10–R12): MCP `tools/list` entries become `Tool`s
 * named `mcp__<serverId>__<sanitized tool>` in the registry catalog. The
 * capability declaration follows the S-07 mapping table — `readOnlyHint:true`
 * lowers the effect to `read`, everything else stays `execute` — and the
 * scope is `outside` (annotations are untrusted hints, never grants).
 *
 * 〔2026-12-10 修订〕App-awareness (R22/R23/R33, card R6.4): the binding and
 * visibility of a listing decide whether the tool is registered at all, the
 * `timeoutHint` annotation clamps the per-call deadline, and the result's
 * `meta` is normalized so the catalog binding stays the single source of
 * truth. `describeTool` exposes the same facts to the directory service.
 *
 * 〔2026-12-10 修订 · R11〕builtin servers are the ONE `outside` exception:
 * their path arguments are workspace-confined by the port (R32), so their
 * tools project `scope: 'workspace'` — effect mapping unchanged.
 *
 * 〔2026-12-12 实施修订 · 卡 R9.9〕a builtin may declare that SOME of its
 * calls reach outside the workspace (`reachesOutside`). Its tools then carry
 * the S-02 R21 per-call capability `capabilityOf`: such a call is `outside`,
 * every other call keeps `workspace`. The static capability — the catalog
 * value — stays `workspace`.
 */

/** The projection's view of a builtin's `reachesOutside` declaration: does this call reach outside? */
export type ReachesOutside = (tool: string, args: unknown) => boolean

/** The projected-name prefix (S-02 R1 grammar `mcp__<id>__<tool>`). */
export const MCP_PROJECTION_PREFIX = 'mcp__'
/** Max length of the sanitized tool segment (S-02 R1 / S-07 R10). */
export const SANITIZED_MAX_LENGTH = 64

/** R33 bounds for a valid `annotations.timeoutHint` (ms). */
export const MCP_TIMEOUT_HINT_MIN_MS = 30_000
export const MCP_TIMEOUT_HINT_MAX_MS = 600_000

/** The projected capability scope: `workspace` for builtins only (R11 修订). */
export type ProjectedScope = 'workspace' | 'outside'

/**
 * R10 sanitizer: ASCII uppercase → lowercase; every contiguous run of
 * characters outside `[a-z0-9_-]` collapses to a single `_`; the result is
 * truncated to 64 characters; an empty result becomes `_`.
 */
export function sanitizeToolName(raw: string): string {
  const lowered = raw.replace(/[A-Z]/g, (char) => char.toLowerCase())
  const replaced = lowered.replace(/[^a-z0-9_-]+/g, '_')
  const truncated = replaced.slice(0, SANITIZED_MAX_LENGTH)
  return truncated === '' ? '_' : truncated
}

/**
 * R11 capability mapping: the only consumed hint is `readOnlyHint:true`
 * (effect drops to `read`); every other shape — absent, false, destructive —
 * projects as `execute`. The scope is `outside` for user servers; the R11
 * 〔2026-12-10 修订〕builtin exception projects `workspace` (R32: the builtin
 * port confines every path argument to the workspace root).
 */
export function capabilityForTool(annotations: McpToolAnnotations | undefined | null, scope: ProjectedScope = 'outside'): Capability {
  if (annotations?.readOnlyHint === true) {
    return { effect: 'read', scope }
  }
  return { effect: 'execute', scope }
}

/**
 * R33: a positive-integer `timeoutHint` clamps to [30_000, 600_000]; absent
 * or invalid values keep the R7 default (undefined → no override).
 */
export function timeoutHintMs(annotations: McpToolAnnotations | undefined | null): number | undefined {
  const hint = annotations?.timeoutHint
  if (hint === undefined || !Number.isInteger(hint) || hint <= 0) return undefined
  return Math.min(MCP_TIMEOUT_HINT_MAX_MS, Math.max(MCP_TIMEOUT_HINT_MIN_MS, hint))
}

/** One App binding as the catalog records it (R22), visibility defaulted. */
export interface McpToolUiBinding {
  resourceUri: string
  visibility: ('model' | 'app')[]
}

const DEFAULT_UI_VISIBILITY: readonly ('model' | 'app')[] = ['model', 'app']

/**
 * R22: the listing's App binding. Only a string starting with `ui://` binds —
 * any other type or prefix (absent included) means unbound, never an error.
 * `visibility` defaults to `['model','app']`.
 */
export function uiOf(listing: McpToolListing): McpToolUiBinding | null {
  const resourceUri = listing.ui?.resourceUri
  if (typeof resourceUri !== 'string' || !resourceUri.startsWith('ui://')) return null
  return {
    resourceUri,
    visibility: listing.ui?.visibility !== undefined ? [...listing.ui.visibility] : [...DEFAULT_UI_VISIBILITY],
  }
}

/** R22: `visibility` exactly `['app']` → not registered, model never sees it. */
export function isAppOnly(binding: McpToolUiBinding): boolean {
  return binding.visibility.length === 1 && binding.visibility[0] === 'app'
}

/**
 * The validated binding WITHOUT the visibility default — the tools-route item
 * keeps `visibility` absent when the upstream omitted it (the `McpTool` shape
 * distinguishes "defaulted" from "upstream-sent").
 */
export function uiBindingOf(listing: McpToolListing): McpToolUi | undefined {
  const resourceUri = listing.ui?.resourceUri
  if (typeof resourceUri !== 'string' || !resourceUri.startsWith('ui://')) return undefined
  return listing.ui
}

/** R28: the App forwarding path accepts the tool (visibility includes 'app'). */
export function isAppCallable(binding: McpToolUiBinding): boolean {
  return binding.visibility.includes('app')
}

/** One projected tool plus the upstream name its execute closure calls. */
export interface ProjectedTool {
  /** Registry key `mcp__<serverId>__<sanitized>` (R10, collision-suffixed). */
  name: string
  /** The MCP tool's original (pre-sanitize) name for `callTool` (S-07 接口). */
  rawName: string
  tool: Tool<unknown>
}

/** Service-side view of one listed tool (S-07 R22/R28/R33; card R6.4 §3/§5). */
export interface DescribedMcpTool {
  /** The MCP tool's original name. */
  rawName: string
  /** Registry name `mcp__<serverId>__<sanitised>` (collision-fitted, R10). */
  projectedName: string
  /** The R22 binding, `null` when unbound. */
  ui: McpToolUiBinding | null
  capability: Capability
  /**
   * R11 修订: the capability of ONE call, present only for a builtin that
   * declares `reachesOutside` — the App-forwarded route judges with it.
   */
  capabilityOfArgs?: ((args: unknown) => Capability)
  /** The R33 clamped per-call deadline; `undefined` → the 30_000 default. */
  timeoutMs: number | undefined
  /** Registered for the model (R22: visibility is not exactly `['app']`). */
  registered: boolean
  /** Callable through the App forwarding path (R28: visibility has 'app'). */
  appCallable: boolean
}

/** R10 collision-fitting over the FULL listing set: raw name → projected. */
interface NamedListing {
  listing: McpToolListing
  name: string
}

function assignNames(serverId: string, listings: readonly McpToolListing[]): NamedListing[] {
  const taken = new Set<string>()
  const named: NamedListing[] = []
  for (const listing of listings) {
    const base = sanitizeToolName(listing.name)
    let name = `${MCP_PROJECTION_PREFIX}${serverId}__${base}`
    let suffix = 2
    while (taken.has(name)) {
      const suffixText = `_${suffix}`
      const trimmed = base.slice(0, SANITIZED_MAX_LENGTH - suffixText.length)
      name = `${MCP_PROJECTION_PREFIX}${serverId}__${trimmed}${suffixText}`
      suffix += 1
    }
    taken.add(name)
    named.push({ listing, name })
  }
  return named
}

/**
 * Projects one server's tool listings into registry-ready `Tool`s. Collisions
 * after sanitization get `_2`, `_3`, … suffixes (R10) fitted across the FULL
 * listing set, so a later app-only filter cannot shift a model tool's name.
 * R22: a tool whose visibility is exactly `['app']` is not projected at all.
 * `scope` is `'workspace'` for builtin servers only (R11 修订, R32);
 * `reachesOutside` is that builtin's declaration — consulted for `workspace`
 * scope only (card R9.9).
 */
export function projectMcpTools(
  serverId: string,
  listings: readonly McpToolListing[],
  mcp: McpRuntimePort,
  scope: ProjectedScope = 'outside',
  reachesOutside?: ReachesOutside,
): ProjectedTool[] {
  const projected: ProjectedTool[] = []
  for (const { listing, name } of assignNames(serverId, listings)) {
    const binding = uiOf(listing)
    if (binding !== null && isAppOnly(binding)) continue
    projected.push({
      name,
      rawName: listing.name,
      tool: buildTool(serverId, listing, name, mcp, scope, scope === 'workspace' ? reachesOutside : undefined),
    })
  }
  return projected
}

/**
 * The directory service's view of one listed tool (card R6.4 §3): binding,
 * visibility, projected capability and deadline, and the projected registry
 * name — the permission decision `key` the runner derives for a projected
 * tool (`tools/runner.ts`: `key = tool.target?.(input) ?? tool.name`;
 * projected tools declare no `target`, so the key IS the projected name).
 * The capability follows the R11 mapping with the caller's scope (`workspace`
 * for the service's builtins, `outside` otherwise). `null` when the server
 * does not list the tool under that original name. With a builtin's
 * `reachesOutside` declaration (card R9.9) the description also carries the
 * per-call capability `capabilityOfArgs`.
 */
export function describeTool(
  serverId: string,
  listings: readonly McpToolListing[],
  rawName: string,
  scope: ProjectedScope = 'outside',
  reachesOutside?: ReachesOutside,
): DescribedMcpTool | null {
  const named = assignNames(serverId, listings).find((entry) => entry.listing.name === rawName)
  if (named === undefined) return null
  const ui = uiOf(named.listing)
  const capability = capabilityForTool(named.listing.annotations, scope)
  const perCall = perCallCapabilityOf(rawName, capability, scope, reachesOutside)
  return {
    rawName,
    projectedName: named.name,
    ui,
    capability,
    ...(perCall !== undefined ? { capabilityOfArgs: perCall } : {}),
    timeoutMs: timeoutHintMs(named.listing.annotations),
    registered: ui === null || !isAppOnly(ui),
    // R28/R22: visibility defaults to ['model','app'], so an unbound tool is
    // App-callable unless its binding restricts the visibility.
    appCallable: ui === null || isAppCallable(ui),
  }
}

/**
 * R11 修订 (card R9.9): the S-02 R21 per-call capability of a builtin tool —
 * `outside` when the declaration says this call reaches outside the
 * workspace, the static capability otherwise. `undefined` for user servers,
 * for `outside` scope, and without a declaration: those never judge per call.
 */
function perCallCapabilityOf(
  tool: string,
  capability: Capability,
  scope: ProjectedScope,
  reachesOutside?: ReachesOutside,
): ((args: unknown) => Capability) | undefined {
  if (scope !== 'workspace' || reachesOutside === undefined) return undefined
  return (args: unknown): Capability =>
    reachesOutside(tool, args) ? { effect: capability.effect, scope: 'outside' } : capability
}

/**
 * Builds the registry `Tool` (R12): the catalog `parameters` carry the MCP
 * `inputSchema` verbatim (attached as zod meta, so `z.toJSONSchema` emits it
 * unchanged); runtime validation stays the shallow "args is a JSON object"
 * check; the execute closure calls `callTool` with the pre-sanitize name.
 */
function buildTool(
  serverId: string,
  listing: McpToolListing,
  name: string,
  mcp: McpRuntimePort,
  scope: ProjectedScope,
  reachesOutside?: ReachesOutside,
): Tool<unknown> {
  const capability = capabilityForTool(listing.annotations, scope)
  const binding = uiOf(listing)
  const timeoutMs = timeoutHintMs(listing.annotations)
  const inputSchema = z.looseObject({}).meta({ ...listing.inputSchema }) as unknown as z.ZodType<Record<string, unknown>>
  const capabilityOf = perCallCapabilityOf(listing.name, capability, scope, reachesOutside)
  return {
    name,
    description: listing.description,
    inputSchema,
    capability,
    // R11 修订: only a declaring builtin's tools judge per call.
    ...(capabilityOf !== undefined ? { capabilityOf } : {}),
    // R33: the clamped hint is also the runner's per-call timeout.
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    async execute(input, ctx) {
      const args = (typeof input === 'object' && input !== null ? input : {}) as JsonValue
      const result = await mcp.callTool(serverId, listing.name, args, {
        signal: ctx.signal,
        // Card MCP 收尾: a sampling/elicitation request the server sends while
        // this call is outstanding belongs to THIS session turn (R13–R16).
        owner: { sessionId: ctx.sessionId, turnId: ctx.turnId },
        sessionId: ctx.sessionId, // R32a: the built-ins resolve their workspace per session.
        // R33: the same clamped value rides every call (the route matches).
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      })
      if (result.ok) return okWithMeta(result, binding)
      return { ok: false, error: result.error }
    },
  }
}

/**
 * R23/R22 (〔2026-12-10〕): `meta` is the answer's `_meta` when it is a JSON
 * object, else `{}`, normalized so the catalog binding is the only source of
 * truth — a bound tool gets `meta.ui.resourceUri` forced to the catalog
 * binding; an unbound tool drops a result-claimed `ui` / `ui/resourceUri`
 * (the answer's JSON cannot declare an App). Returned on the ok result only
 * when non-empty; the runner copies it to the completed frame, never to the
 * model (S-02 输出约定).
 */
function okWithMeta(result: Extract<McpToolResult, { ok: true }>, binding: McpToolUiBinding | null): Extract<ToolResult, { ok: true }> {
  const meta: Record<string, unknown> = isPlainJsonObject(result.meta) ? { ...result.meta } : {}
  if (binding !== null) {
    const inner = isPlainJsonObject(meta.ui) ? meta.ui : {}
    meta.ui = { ...inner, resourceUri: binding.resourceUri }
  } else {
    delete meta.ui
    delete meta['ui/resourceUri']
  }
  if (Object.keys(meta).length === 0) return { ok: true, output: result.output }
  return { ok: true, output: result.output, meta }
}
