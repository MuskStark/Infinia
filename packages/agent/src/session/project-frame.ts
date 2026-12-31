import type { Event } from '@infinia/v2-protocol'

import { foldEvent, initialState } from './fold.js'
import type { SessionLogService } from './service.js'
import type { SessionState } from './state.js'
import type { SessionCreateFields } from './session-wiring.js'

/**
 * The creation frames of `SessionService.createSession` (S-04 E1 + specs/
 * projects R3, card P1): appends `session.created`, folds it, then — for a
 * project-scoped session — appends + folds the immutable `session.project.set`
 * frame right after, and finally the `session.updated` frame carrying the
 * R27〔2026-12-26 补〕 initial fields the caller passed (`subagentModel`,
 * `economy`; absent keys append nothing, E27). Returns the folded state and the
 * events in `seq` order, ready for the ordered publish pipeline (S-04 R2).
 * Extracted from the orchestrator to keep every file under the 500-line rule
 * (plan §2.3 rule 5).
 */
export async function appendCreationFrames(
  logs: SessionLogService,
  sessionId: string,
  ts: string,
  projectId: string | undefined,
  fields: SessionCreateFields | undefined,
): Promise<{ state: SessionState; events: Event[] }> {
  const seq = await logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.created', payload: { sessionId } })
  const created: Event = { seq, ts, sessionId, turnId: null, type: 'session.created', payload: { sessionId } }
  const state = foldEvent(initialState(), created)
  const events: Event[] = [created]
  if (projectId !== undefined) {
    const projectSeq = await logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.project.set', payload: { projectId } })
    const projectEvent: Event = { seq: projectSeq, ts, sessionId, turnId: null, type: 'session.project.set', payload: { projectId } }
    foldEvent(state, projectEvent)
    events.push(projectEvent)
  }
  // R27: the initial session fields ride one `session.updated` patch, verbatim.
  const patch: Record<string, unknown> = {}
  if (fields?.subagentModel !== undefined) patch.subagentModel = fields.subagentModel
  if (fields?.economy !== undefined) patch.economy = fields.economy
  if (Object.keys(patch).length === 0) return { state, events }
  const patchSeq = await logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.updated', payload: { sessionId, patch } })
  const patchEvent: Event = { seq: patchSeq, ts, sessionId, turnId: null, type: 'session.updated', payload: { sessionId, patch } }
  foldEvent(state, patchEvent)
  events.push(patchEvent)
  return { state, events }
}
