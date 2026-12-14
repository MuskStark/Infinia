import type { Event } from '@infinia/v2-protocol'

import { foldEvent, initialState } from './fold.js'
import type { SessionLogService } from './service.js'
import type { SessionState } from './state.js'

/**
 * The creation frames of `SessionService.createSession` (S-04 E1 + specs/
 * projects R3, card P1): appends `session.created`, folds it, then — for a
 * project-scoped session — appends + folds the immutable `session.project.set`
 * frame right after. Returns the folded state and the events in `seq` order,
 * ready for the ordered publish pipeline (S-04 R2). Extracted from the
 * orchestrator to keep every file under the 500-line rule (plan §2.3 rule 5).
 */
export async function appendCreationFrames(
  logs: SessionLogService,
  sessionId: string,
  ts: string,
  projectId: string | undefined,
): Promise<{ state: SessionState; events: Event[] }> {
  const seq = await logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.created', payload: { sessionId } })
  const created: Event = { seq, ts, sessionId, turnId: null, type: 'session.created', payload: { sessionId } }
  const state = foldEvent(initialState(), created)
  if (projectId === undefined) return { state, events: [created] }
  const projectSeq = await logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.project.set', payload: { projectId } })
  const projectEvent: Event = { seq: projectSeq, ts, sessionId, turnId: null, type: 'session.project.set', payload: { projectId } }
  foldEvent(state, projectEvent)
  return { state, events: [created, projectEvent] }
}
