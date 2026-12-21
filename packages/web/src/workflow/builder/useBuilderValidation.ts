/*
 * Live validation of the builder (moved from editor/useWorkflowValidation.ts
 * by card E2; ui-workflow R19): 300 ms debounce over the document's graph →
 * `POST /workflows/validate` through the client SDK (`api.workflows.validate`).
 * Holds `{valid, errors}` for the canvas badges and `ctx.validation`. Skipped
 * while a save is in flight (the PUT's 422 stays authoritative for the save
 * flow), and never fires without an Api (bare previews / tests that pass
 * api: null).
 */
import { useEffect, useRef, useState } from 'react'
import type { Api } from '@infinia/v2-client'
import type { WorkflowGraph } from '@infinia/v2-protocol'

import type { BuilderIssue } from './contracts.js'

export interface BuilderValidationState {
  valid: boolean
  errors: BuilderIssue[]
}

const DEBOUNCE_MS = 300

const IDLE: BuilderValidationState = { valid: true, errors: [] }

/**
 * Validates the graph 300 ms after the last change (R19). The returned state
 * starts clean; while a save is in flight the debounce timer is held so the
 * save's own diagnostics do not race the validate round-trip.
 */
export function useBuilderValidation(
  api: Api | null,
  graph: WorkflowGraph,
  paused: boolean,
): BuilderValidationState {
  const [state, setState] = useState<BuilderValidationState>(IDLE)
  const inFlight = useRef<AbortController | null>(null)

  useEffect(() => {
    if (api === null || paused) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      inFlight.current?.abort()
      inFlight.current = controller
      api.workflows
        .validate(graph)
        .then((answer) => {
          if (controller.signal.aborted) return
          // exactOptionalPropertyTypes: the wire's `nodeId?` becomes the
          // builder's narrower issue shape (absent stays absent).
          const issues: BuilderIssue[] = answer.errors.map((issue) =>
            issue.nodeId === undefined
              ? { code: issue.code, message: issue.message }
              : { code: issue.code, message: issue.message, nodeId: issue.nodeId },
          )
          setState({ valid: answer.valid, errors: issues })
        })
        .catch(() => {
          // A failed probe (server restarting) keeps the previous state; the
          // next document change re-arms the debounce.
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, graph, paused])

  return state
}
