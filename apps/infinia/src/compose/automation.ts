import type { NotificationService, ProviderService, ScheduleService, SettingsService, ToolRegistry } from '@infinia/v2-agent'
import type { Clock, Logger, SandboxLevel, StorePort } from '@infinia/v2-protocol'
import type { InMemoryEventBus, ScheduleRoutesDeps } from '@infinia/v2-server'
import type { WorkflowBudgetSources } from './workflow-budget.js'

import { wireSchedules } from './schedules.js'
import { wireWebhooks } from './webhooks.js'
import type { WiredWebhooks } from './webhooks.js'
import { createDefaultModelResolver, wireWorkflows } from './workflows.js'
import type { WiredWorkflows } from './workflows.js'

/**
 * The workflow/schedule block of the composition root (R2.8c/R2.9,
 * S-10/S-11): the workflow engine over the shared store and registry, and
 * the schedule service behind it — the engine hands run frames to the
 * unattended schedule monitor through the holder below, so the schedule
 * service is built right after the engine and assigned into it.
 * Behaviour-preserving move out of `compose.ts` (same construction order).
 * Card W2 adds the webhook triggers (S-11 R17/R18〔2026-12-14 补〕) and the
 * schedule-route facet: the R20 delivery read lives on `ScheduleService`
 * (`listScheduleDeliveries`), whose signature differs from the ledger-reader
 * the scheduler-facing service already exposes.
 */

export interface AutomationWiring {
  store: StorePort
  clock: Clock
  /** The shared registry the `workflow` tool registers into. */
  registry: ToolRegistry
  /** Bound workspace root; `null` when unbound (runs then lack a rules file). */
  workspaceRoot: string | null
  logger: Logger
  bus: InMemoryEventBus
  /** Sync settings holder of `chat.defaultSandbox` (S-10 R19). */
  defaultSandboxRef: { current: SandboxLevel | null }
  notifications: NotificationService
  /** specs/settings R40: the centre gate holder (absent = everything records). */
  notificationsRef?: { current: import('@infinia/v2-protocol').NotificationPolicy }
  /** Budget policy and window usage behind the run gate (specs/workflow R20). */
  budget: WorkflowBudgetSources
  /** The settings document service behind `client.webhookBaseUrl` (card W2). */
  settings: SettingsService
  /** R26: the provider service the `llm` steps' default-model resolver reads. */
  providers: ProviderService
}

export interface WiredAutomation {
  /** The wireWorkflows result: `.service`, `.routeDeps`, `.recover`. */
  workflows: WiredWorkflows
  /** The schedule service (the tick loop's seam and the delivery pipeline). */
  schedules: ScheduleService
  /** The route seam over `schedules` (adds the R20 delivery read, card W2). */
  scheduleRoutes: ScheduleRoutesDeps
  /** The wireWebhooks result (card W2): `.service`, `.routeDeps`. */
  webhooks: WiredWebhooks
  /** Stops the 15 s tick loop (compose teardown); an in-flight beat finishes. */
  stop(): void
}

export function wireAutomation(wiring: AutomationWiring): WiredAutomation {
  // The schedule monitor (S-11) receives the run frames through this holder —
  // the schedule service is built right after the engine and assigned into it.
  const scheduleRef: { current: ScheduleService | null } = { current: null }
  const workflows = wireWorkflows({
    store: wiring.store,
    clock: wiring.clock,
    registry: wiring.registry,
    workspaceRoot: wiring.workspaceRoot,
    logger: wiring.logger,
    bus: wiring.bus,
    defaultSandboxRef: wiring.defaultSandboxRef,
    budget: wiring.budget,
    // R26: `llm` steps stream the settings default model (R11 leg 2).
    resolveModel: createDefaultModelResolver(wiring.providers),
    onRunFrame: (frame, trigger) => {
      const schedules = scheduleRef.current
      if (schedules !== null) void schedules.onRunEvent(frame, trigger)
    },
  })

  // Schedules (R2.9, S-11): CRUD/delivery over the shared store with the
  // engine as delivery port, the 15 s tick loop and unattended notifications.
  const scheduleWiring = wireSchedules({
    store: wiring.store,
    clock: wiring.clock,
    workflows: workflows.service,
    notifications: wiring.notifications,
    ...(wiring.notificationsRef === undefined ? {} : { notificationsRef: wiring.notificationsRef }),
    bus: wiring.bus,
    logger: wiring.logger,
  })
  scheduleRef.current = scheduleWiring.schedules
  scheduleWiring.start()

  // Card W2 (S-11 R17/R18): the webhook triggers over the same engine.
  const webhooks = wireWebhooks({
    store: wiring.store,
    clock: wiring.clock,
    workflows: workflows.service,
    settings: wiring.settings,
    ...(wiring.logger === undefined ? {} : { logger: wiring.logger }),
  })

  // The route facet for the schedule domain: straight delegation plus the R20
  // delivery read (the service's own `listDeliveries` ledger-reader keeps its
  // scheduler-facing keyset shape, so the route name maps across here).
  const schedules = scheduleWiring.schedules
  const scheduleRoutes: ScheduleRoutesDeps = {
    listSchedules: (query) => schedules.listSchedules(query),
    createSchedule: (body) => schedules.createSchedule(body),
    updateSchedule: (scheduleId, body) => schedules.updateSchedule(scheduleId, body),
    fireSchedule: (scheduleId) => schedules.fireSchedule(scheduleId),
    deleteSchedule: (scheduleId) => schedules.deleteSchedule(scheduleId),
    listDeliveries: (scheduleId, query) => schedules.listScheduleDeliveries(scheduleId, query),
  }

  return {
    workflows,
    schedules,
    scheduleRoutes,
    webhooks,
    stop: () => scheduleWiring.stop(),
  }
}
