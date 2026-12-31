import { createApp } from '@infinia/v2-server'
import type { DataRouteDeps, RouteDeps } from '@infinia/v2-server'
import type { FastifyInstance } from 'fastify'

import type { wireAutomation } from './automation.js'
import { createLogReplay } from './replay.js'
import { replayTruncated, serverAppOptions } from './server-bridge.js'
import type { buildRouteDeps } from './routes.js'

/** A route seam the server declares optional but the composition root always builds. */
type Present<Key extends keyof RouteDeps> = Exclude<RouteDeps[Key], undefined>

/** Everything the HTTP host needs, built by the composition root. */
export interface ComposedAppInput {
  token: string
  version: string
  /**
   * 〔2026-12-30 补 · 安全审查，specs/http RULES R54〕desktop launch nonce
   * (`INFINIA_LAUNCH_NONCE`); when set the exempt health answer carries the
   * launch proof the desktop supervisor verifies (specs/desktop R2).
   */
  launchNonce?: string
  extraOrigins: string[]
  /** A loopback bind; `false` only for a confirmed remote one (API-only). */
  local: boolean
  webDir: string | undefined
  logs: Parameters<typeof createLogReplay>[0]
  bus: Parameters<typeof replayTruncated>[0]
  routeDeps: ReturnType<typeof buildRouteDeps>
  data: DataRouteDeps
  automation: ReturnType<typeof wireAutomation>
  /** The log listings service behind `GET /logs`. */
  listings: Present<'logs'>
  updates: Present<'updates'>
  usage: Present<'usage'>
  /** 〔2026-12-26 补〕S-15 R52: the current model prices behind the usage reads. */
  usagePricing: Present<'usagePricing'>
  accountService: Present<'account'>['account']
  catalog: Present<'store'>['catalog']
  pluginStore: Present<'store'>['store']
  storeConfig: Present<'store'>['config']
}

/**
 * The HTTP host of the composed stack: every route seam built by the
 * composition root is handed to the server's `createApp` here, so the root
 * stays a sequence of wiring blocks.
 */
export function createComposedApp(input: ComposedAppInput): FastifyInstance {
  const { routeDeps } = input
  const hardened = serverAppOptions({
    token: input.token,
    version: input.version,
    ...(input.launchNonce === undefined ? {} : { launchNonce: input.launchNonce }),
    extraOrigins: input.extraOrigins,
    replay: createLogReplay(input.logs, input.bus),
    replayTruncated: replayTruncated(input.bus),
    // The one-time host token rides the HTML only for a loopback bind.
    hostTokenInHtml: input.local,
    subscribe: (handler) => input.bus.subscribe(handler),
    ...(input.webDir === undefined ? {} : { staticDir: input.webDir }),
    sessions: routeDeps.sessions,
    settings: routeDeps.settings,
    search: routeDeps.search,
    notifications: routeDeps.notifications,
    data: input.data,
    providers: routeDeps.providers,
    projects: routeDeps.projects,
    memory: routeDeps.memory,
    skills: routeDeps.skills,
    mcp: routeDeps.mcp,
    workflows: input.automation.workflows.routeDeps,
    // Card W6 (specs/http 工具〔2026-12-15 补〕): the workflow tool-node catalog.
    tools: input.automation.workflows.toolCatalogRouteDeps,
    // Card E5a (ui-workflow R30〔2026-12-15 补〕): the AI 搭建 assist stream.
    workflowAssist: input.automation.workflows.assistRouteDeps,
    schedules: input.automation.scheduleRoutes,
    webhooks: input.automation.webhooks.routeDeps,
    // R2.11b (S-14): the agent services satisfy both route seams directly;
    // UsageService behind `GET /api/v1/usage` (S-15「系统」).
    logs: input.listings,
    updates: input.updates,
    usage: input.usage,
    usagePricing: input.usagePricing,
    tasks: routeDeps.tasks,
    ...(routeDeps.translate === undefined ? {} : { translate: routeDeps.translate }),
    // Card W-A (specs/http R47/R48): the suggestion seam and the preview fold
    // reader ride the built route deps.
    ...(routeDeps.suggest === undefined ? {} : { suggest: routeDeps.suggest }),
    preview: routeDeps.preview,
    // Card R10.17/R10.19 (S-24/S-12): the account and store route groups.
    account: { account: input.accountService },
    store: { catalog: input.catalog, store: input.pluginStore, config: input.storeConfig },
  })
  return createApp(hardened)
}
