import type { RouteDeps } from '@infinia/v2-server'

import type { RouteWiring } from './routes.js'

/** Route-dep group reached through `RouteDeps` (the server does not re-export
 * the group interface itself). */
type TaskRoutesDeps = NonNullable<RouteDeps['tasks']>

/**
 * Background-task facet (card C33 + card W3): views over the session task
 * hub — the same source the task-output / task-stop tools serve. Split out of
 * `routes.ts` to keep that file under the 500-line gate (the C26 precedent).
 */
export function taskFacet(wiring: RouteWiring): TaskRoutesDeps {
  const hubOrNull = (): NonNullable<RouteWiring['sessions']['taskHub']> => {
    const hub = wiring.sessions.taskHub
    if (hub === null) throw new Error('no background task registry is wired into this host')
    return hub
  }
  return {
    sessions: {
      get: (sessionId) => wiring.sessions.get(sessionId),
    },
    // specs/http R44: the read-only list + output-slice views.
    tasks: {
      list: (sessionId) => wiring.sessions.taskHub?.list(sessionId) ?? [],
      output: async (sessionId, taskId, offset, limit) => hubOrNull().output(sessionId, taskId, offset, limit),
      // specs/http R45 (card W3): the kill goes through the same registry.
      stop: (sessionId, taskId) => hubOrNull().stop(sessionId, taskId),
    },
  }
}
