import { ScheduleService, Scheduler, WORKFLOWS_ITEM_PREFIX } from '@infinia/v2-agent'
import type { NotificationService, WorkflowService } from '@infinia/v2-agent'
import type { Clock, Event, Logger, StorePort } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

/**
 * Schedule host wiring (S-11, card R2.9 定时任务接进宿主): the ScheduleService
 * over the shared store with the workflow engine as its delivery port, the
 * unattended notifications through the shared NotificationService (whose
 * `notification.created` frames ride the bus on the global channel), and the
 * 15 s tick loop behind `start()`/`stop()`. The instance is structurally the
 * server layer's `RouteDeps['schedules']` — the composition root passes it to
 * `createApp` directly; HTTP mapping stays in the server routes.
 */

export interface ScheduleWiring {
  store: StorePort
  clock: Clock
  /** The workflow engine: existence check, run lookup, trigger deliveries. */
  workflows: WorkflowService
  /** Producer of the unattended approval/failure notifications (S-11 通知). */
  notifications: NotificationService
  /** Live fan-out for the global `notification.created` frames. */
  bus: InMemoryEventBus
  logger?: Logger
}

export interface WiredSchedules {
  /** The service seam behind `/schedules` and the scheduler. */
  schedules: ScheduleService
  /** The tick loop; started by {@link start}, stopped by {@link stop}. */
  scheduler: Scheduler
  /** Starts the 15 s tick loop at boot (first beat one tick later). */
  start: () => void
  /** Stops the tick loop (compose teardown); an in-flight beat finishes. */
  stop: () => void
}

export function wireSchedules(wiring: ScheduleWiring): WiredSchedules {
  const workflows = wiring.workflows
  const schedules = new ScheduleService({
    store: wiring.store,
    clock: wiring.clock,
    workflows: {
      exists: async (workflowId) => (await wiring.store.get(WORKFLOWS_ITEM_PREFIX + workflowId)) !== null,
      getRun: (runId) => workflows.getRun(runId).catch(() => null),
      startRunForTrigger: (request) => workflows.startRunForTrigger(request),
    },
    notifications: wiring.notifications,
    onFrame: (event: Event) => wiring.bus.publish(event),
    ...(wiring.logger !== undefined ? { logger: wiring.logger } : {}),
  })
  const scheduler = new Scheduler({
    clock: wiring.clock,
    schedules,
    onFire: (schedule, outcome) => {
      wiring.logger?.info('schedule delivered', {
        scheduleId: schedule.id,
        workflowId: schedule.workflowId,
        outcome: outcome.run === null ? 'error' : 'started',
        runId: outcome.run?.id ?? null,
      })
    },
    ...(wiring.logger !== undefined ? { logger: wiring.logger } : {}),
  })
  return {
    schedules,
    scheduler,
    start: () => scheduler.start(),
    stop: () => scheduler.stop(),
  }
}
