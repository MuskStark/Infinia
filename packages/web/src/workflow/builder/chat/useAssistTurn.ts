/*
 * One copilot turn (ui-workflow R30〔2026-12-21 重写〕): `useAssistTurn` sends
 * a message through `api.workflows.assist` and folds the stream's events
 * into the conversation — deltas append to the assistant bubble,
 * `assist.tool` events upsert the tool-activity rows, each `assist.applied`
 * is handed to the shell AT ONCE (`onApplied` lands it on the canvas as one
 * history step and returns the committed document, so the next edit of the
 * same turn merges against that document and not against a stale render),
 * and the typed `error` event (or a thrown `ApiError`) ends the turn with
 * the failure line. Stop aborts through the request signal — edits already
 * applied stay on the canvas. The conversation is plain text turns; the
 * panel may seed it from and persist it to local storage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '@infinia/v2-client'
import type { AssistApplied, AssistMessage, AssistReceipt, AssistRequest, WorkflowGraph } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'
import type { BuilderContext } from '../contracts.js'
import { missingRequiredCount } from '../model.js'

/** One tool call of the current turn (the panel's activity row). */
export interface AssistToolRow {
  readonly id: string
  readonly name: string
  readonly state: 'calling' | 'done' | 'failed'
  readonly detail?: string
}

/** One edit of a turn that landed on the canvas (the receipt badge). */
export interface AssistEdit {
  readonly summary: string
  readonly receipt: AssistReceipt
  readonly changedNodeIds: readonly string[]
}

/** One conversation entry: a user message or a (possibly streaming) answer. */
export interface AssistTurn {
  readonly role: 'user' | 'assistant'
  readonly text: string
  /** Assistant turns: the tool-activity rows in call order. */
  readonly tools?: readonly AssistToolRow[]
  /** Assistant turns: the edits that landed, in order; empty until one does. */
  readonly edits?: readonly AssistEdit[]
  /** Assistant turns: the failure line; null when the turn ended normally. */
  readonly error?: string | null
  /** Assistant turns: the coded error's code, when the stream carried one. */
  readonly errorCode?: string | null
}

export interface UseAssistTurnOptions {
  readonly ctx: BuilderContext
  readonly doc: EditorDocumentData
  /** The ids selected on the canvas when the message is sent (≤ 32). */
  readonly selectionIds: readonly string[]
  /**
   * Lands one applied edit on the canvas and returns the committed document
   * (null when the shell refused it). Called synchronously, in stream order;
   * `base` is the graph the edit started from, so the user's own concurrent
   * edits on the canvas are merged, not overwritten.
   */
  onApplied(applied: AssistApplied, base: WorkflowGraph): EditorDocumentData | null
  /** The conversation restored from a previous visit, oldest first. */
  readonly initialTurns?: readonly AssistTurn[]
  /**
   * The model id the picker chose for this workflow (R39); read at send time,
   * so a pick made between two messages applies to the next one. Absent or
   * null = the settings default model.
   */
  readonly modelId?: string | null
}

export interface UseAssistTurn {
  /** The conversation so far, oldest first. */
  readonly turns: readonly AssistTurn[]
  /** True while a turn streams. */
  readonly busy: boolean
  send(message: string): void
  stop(): void
  /** Empties the conversation (the header's clear icon; idle only). */
  clear(): void
}

/** The protocol's caps the panel respects when building a request. */
const HISTORY_LIMIT = 40
const DIAGNOSTICS_LIMIT = 100
const SELECTION_LIMIT = 32

/**
 * The client-side facts the shell already computes, as short strings for the
 * model: nodes with missing required inputs, tools not in the catalog, and
 * the validation probe's errors.
 */
export function diagnosticsOf(doc: EditorDocumentData, ctx: BuilderContext): string[] {
  const lines: string[] = []
  for (const node of doc.graph.nodes) {
    const missing = missingRequiredCount(node, ctx.catalog)
    if (missing > 0) lines.push(`node ${node.id}: ${String(missing)} required input(s) missing`)
    if (node.type === 'tool' && !ctx.catalog.some((tool) => tool.name === node.tool)) {
      lines.push(`node ${node.id}: tool "${node.tool}" is not in the catalog`)
    }
  }
  for (const issue of ctx.validation.errors) {
    lines.push(
      issue.nodeId === undefined ? `${issue.code}: ${issue.message}` : `${issue.code} at ${issue.nodeId}: ${issue.message}`,
    )
  }
  return lines.slice(0, DIAGNOSTICS_LIMIT)
}

/** The transcript slice the next request carries (user/assistant pairs). */
function historyOf(turns: readonly AssistTurn[]): AssistMessage[] {
  const messages: AssistMessage[] = []
  for (const turn of turns) {
    if (turn.role === 'user') {
      messages.push({ role: 'user', content: turn.text })
      continue
    }
    // An answer that only edited carries its edit summaries as its text.
    const content = turn.text !== '' ? turn.text : (turn.edits ?? []).map((edit) => edit.summary).join('；')
    if (content !== '') messages.push({ role: 'assistant', content })
  }
  return messages.slice(-HISTORY_LIMIT)
}

export function useAssistTurn(options: UseAssistTurnOptions): UseAssistTurn {
  const [turns, setTurns] = useState<readonly AssistTurn[]>(() => options.initialTurns ?? [])
  const [busy, setBusy] = useState(false)
  const ctxRef = useRef(options.ctx)
  ctxRef.current = options.ctx
  // The document edits merge against: the shell's current one, replaced by
  // what `onApplied` committed so back-to-back edits never see a stale render.
  const docRef = useRef(options.doc)
  docRef.current = options.doc
  const selectionRef = useRef(options.selectionIds)
  selectionRef.current = options.selectionIds
  const modelRef = useRef(options.modelId)
  modelRef.current = options.modelId
  const appliedRef = useRef(options.onApplied)
  appliedRef.current = options.onApplied
  const turnsRef = useRef(turns)
  turnsRef.current = turns
  const busyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  // Leaving the page ends the turn: an unmounted panel must not keep the
  // model running for an answer nobody will see.
  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  /** Folds `update` into the last (streaming) assistant turn. */
  const patchLast = useCallback((update: (turn: AssistTurn) => AssistTurn): void => {
    setTurns((current) => {
      if (current.length === 0) return current
      const last = current[current.length - 1]
      if (last === undefined || last.role !== 'assistant') return current
      return [...current.slice(0, -1), update(last)]
    })
  }, [])

  const fold = useCallback(
    async (controller: AbortController, history: readonly AssistMessage[], message: string): Promise<void> => {
      const api = ctxRef.current.api
      if (api === null) return
      const doc = docRef.current
      const diagnostics = diagnosticsOf(doc, ctxRef.current)
      const selection = selectionRef.current.slice(0, SELECTION_LIMIT)
      const baseRef = { current: doc.graph }
      const request: AssistRequest = {
        message,
        history: [...history],
        canvas: {
          name: doc.name,
          graph: doc.graph,
          ...(doc.description !== undefined ? { description: doc.description } : {}),
          ...(selection.length > 0 ? { selection } : {}),
        },
        ...(diagnostics.length > 0 ? { diagnostics } : {}),
        ...(modelRef.current ? { model: modelRef.current } : {}),
      }
      try {
        for await (const event of api.workflows.assist(request, { signal: controller.signal })) {
          if (event.type === 'assist.delta') {
            patchLast((turn) => ({ ...turn, text: turn.text + event.text }))
          } else if (event.type === 'assist.tool') {
            patchLast((turn) => {
              const rows = turn.tools ?? []
              const existing = rows.findIndex((row) => row.id === event.id)
              const row: AssistToolRow = {
                id: event.id,
                name: event.name,
                state: event.state,
                ...(event.detail !== undefined ? { detail: event.detail } : {}),
              }
              const tools = existing === -1 ? [...rows, row] : rows.map((entry, at) => (at === existing ? row : entry))
              return { ...turn, tools }
            })
          } else if (event.type === 'assist.applied') {
            const committed = appliedRef.current(event, baseRef.current)
            // The server builds every later edit of the turn on this graph,
            // so the next merge is measured from it whether or not it landed.
            baseRef.current = event.graph
            if (committed === null) continue
            docRef.current = committed
            patchLast((turn) => ({
              ...turn,
              edits: [
                ...(turn.edits ?? []),
                { summary: event.summary, receipt: event.receipt, changedNodeIds: event.changedNodeIds },
              ],
            }))
          } else if (event.type === 'error') {
            patchLast((turn) => ({ ...turn, error: event.error.message, errorCode: event.error.code }))
          }
        }
      } catch (thrown) {
        // An aborted turn keeps its partial text and stays quiet; any other
        // failure shows the server's coded message (a stream error event has
        // already patched it).
        if (!controller.signal.aborted) {
          const line = thrown instanceof ApiError ? thrown.message : thrown instanceof Error ? thrown.message : ''
          const code = thrown instanceof ApiError ? thrown.code : ''
          patchLast((turn) => ({
            ...turn,
            error: turn.error ?? (line === '' ? null : line),
            errorCode: turn.errorCode ?? (code === '' ? null : code),
          }))
        }
      } finally {
        abortRef.current = null
        busyRef.current = false
        setBusy(false)
      }
    },
    [patchLast],
  )

  const send = useCallback(
    (message: string): void => {
      const trimmed = message.trim()
      if (trimmed === '' || busyRef.current || ctxRef.current.api === null) return
      const history = historyOf(turnsRef.current)
      const controller = new AbortController()
      abortRef.current = controller
      busyRef.current = true
      setTurns((current) => [
        ...current,
        { role: 'user', text: trimmed },
        { role: 'assistant', text: '', tools: [], edits: [], error: null, errorCode: null },
      ])
      setBusy(true)
      void fold(controller, history, trimmed)
    },
    [fold],
  )

  const stop = useCallback((): void => {
    abortRef.current?.abort()
  }, [])

  const clear = useCallback((): void => {
    if (busyRef.current) return
    setTurns([])
  }, [])

  return useMemo<UseAssistTurn>(
    () => ({ turns, busy, send, stop, clear }),
    [turns, busy, send, stop, clear],
  )
}
