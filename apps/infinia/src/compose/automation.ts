import type { NotificationService, ScheduleService, ToolRegistry } from '@infinia/v2-agent'
import type { Clock, Logger, SandboxLevel, StorePort } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'
import type { WorkflowBudgetSources } from './workflow-budget.js'

import { wireSchedules } from './schedules.js'
import { wireWorkflows } from './workflows.js'
import type { WiredWorkflows } from './workflows.js'

/**
 * The workflow/schedule block of the composition root (R2.8c/R2.9,
 * S-10/S-11): the workflow engine over the shared store and registry, and
 * the schedule service behind it — the engine hands run frames to the
 * unattended schedule monitor through the holder below, so the schedule
 * service is built right after the engine and assigned into it.
 * Behaviour-preserving move out of `compose.ts` (same construction order).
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
}

export interface WiredAutomation {
  /** The wireWorkflows result: `.service`, `.routeDeps`, `.recover`. */
  workflows: WiredWorkflows
  /** The schedule service; structurally `RouteDeps['schedules']`. */
  schedules: ScheduleService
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
    onRunFrame: (frame, trigger) => {
      const schedules = scheduleRef.current
      if (schedules !== null) void schedules.onRunEvent(frame, trigger)
    },
  })

  // Schedules (R2.9, S-11): CRUD/delivery over the shared store with the
  // engine as delivery port, the 15 s tick loop and unattended notifications;
  // structurally RouteDeps['schedules'], passed straight to createApp below.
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

  return { workflows, schedules: scheduleWiring.schedules, stop: () => scheduleWiring.stop() }
}
