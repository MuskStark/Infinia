/*
 * Editor document + history (card W3; ui-workflow R15/R20/R22, examples E19
 * and E22): the non-visual half of the canvas editor. The document is the
 * `{name, description, graph}` triple the run page loads from
 * `GET /workflows/:id`; the canvas view and the JSON view are two read-outs
 * of the same document (R15), so every mutation of either goes through
 * `replace()` as exactly one history step (R20: one step per drag end, form
 * change, node/edge edit, auto layout or JSON-view submission).
 *
 * The history stack is capped at 100 entries; saving and discarding clear it
 * (R20 历史在保存与放弃时清空) and pin the saved snapshot the `dirty` flag is
 * measured against. Pure logic — no React, no I/O.
 */

import type { WorkflowGraph } from '@infinia/v2-protocol'

/** One document state: the editable projection of `GET /workflows/:id`. */
/** Value identity of a document: two states with the same content are the same. */
function documentKey(doc: EditorDocumentData): string {
  return JSON.stringify({ name: doc.name, description: doc.description, graph: doc.graph })
}

export interface EditorDocumentData {
  readonly name: string
  /** Editable in the inspector's unselected state (ui-workflow R18). */
  readonly description?: string
  readonly graph: WorkflowGraph
}

/** The history stack cap (ui-workflow R20: 上限 100 步). */
export const HISTORY_LIMIT = 100

/** Shallow-freezes a document state so history entries cannot be mutated. */
function freezeData(data: EditorDocumentData): EditorDocumentData {
  return Object.freeze({ ...data })
}

/**
 * The document with its undo/redo stacks and saved snapshot. Mutators are
 * the only writers; `replace()` is the single entry point for public
 * mutations (canvas operations, auto layout, JSON-view submission), so each
 * call is exactly one history step (ui-workflow R20).
 */
export class WorkflowEditor {
  private current: EditorDocumentData
  private saved: EditorDocumentData
  private past: EditorDocumentData[] = []
  private future: EditorDocumentData[] = []

  private constructor(data: EditorDocumentData) {
    this.current = data
    this.saved = data
  }

  /** Opens the editor on a loaded workflow; the load state is the snapshot. */
  static create(data: EditorDocumentData): WorkflowEditor {
    return new WorkflowEditor(freezeData(data))
  }

  /** The current document state (render both canvas and JSON view from it). */
  get data(): EditorDocumentData {
    return this.current
  }

  /** True while an undo step is available (ui-workflow R20 button gating). */
  get canUndo(): boolean {
    return this.past.length > 0
  }

  /** True while a redo step is available (ui-workflow R20 button gating). */
  get canRedo(): boolean {
    return this.future.length > 0
  }

  /** True when the document differs from the last saved snapshot (R15/E17). */
  get dirty(): boolean {
    return this.current !== this.saved && documentKey(this.current) !== documentKey(this.saved)
  }

  /**
   * Commits `next` as the new document state — one history step (R20).
   * Canvas operations pass the document an operation returned; the JSON view
   * passes the parsed submission. A fresh commit discards the redo stack.
   */
  replace(next: EditorDocumentData): void {
    this.past.push(this.current)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future = []
    this.current = freezeData(next)
  }

  /** Restores the previous state; a no-op when the undo stack is empty. */
  undo(): void {
    const previous = this.past.pop()
    if (previous === undefined) return
    this.future.push(this.current)
    this.current = previous
  }

  /** Re-applies the last undone state; a no-op when the redo stack is empty. */
  redo(): void {
    const next = this.future.pop()
    if (next === undefined) return
    this.past.push(this.current)
    this.current = next
  }

  /**
   * Records the state that was sent (`sent`, the current state by default)
   * as saved after `PUT /workflows/:id` settled, and — when nothing changed
   * meanwhile — clears history, the R20 rule that saving wipes the stacks.
   * An edit made while the request was in flight stays unsaved: `dirty` keeps
   * reporting it and its history stays undoable.
   */
  markSaved(sent: EditorDocumentData = this.current): void {
    this.saved = sent
    if (this.dirty) return
    this.saved = this.current
    this.past = []
    this.future = []
  }

  /**
   * Discards unsaved work (E22 放弃): restores the saved snapshot and clears
   * history, so `dirty`, `canUndo` and `canRedo` all fall back to false.
   */
  reset(): void {
    this.current = this.saved
    this.past = []
    this.future = []
  }
}
