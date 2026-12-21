/*
 * Colour helpers of the builder's canvas (card E2): the identity colour of
 * a node (kind colour; a tool wears its category's colour) and the tint /
 * border derivations the card chrome paints with. Colors come from
 * `KIND_COLORS` / `TYPE_COLORS` in model.ts; the alpha suffixes derive the
 * original's tinted background and half-opacity border.
 */
import type { WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool } from './contracts.js'
import { KIND_COLORS, categoryOf } from './model.js'

/** The identity colour of one node (tool → its category colour). */
export function nodeColorOf(node: WorkflowGraphNode, catalog: readonly CatalogTool[]): string {
  switch (node.type) {
    case 'start':
      return KIND_COLORS.start
    case 'llm':
      return KIND_COLORS.llm
    case 'condition':
      return KIND_COLORS.condition
    case 'note':
      return KIND_COLORS.note
    case 'tool':
      return KIND_COLORS[categoryOf(node.tool, catalog)]
  }
}

/** Appends an alpha byte to one of the model's `#rrggbb` colours. */
export function withAlpha(color: string, alpha: string): string {
  return `${color}${alpha}`
}

/** ~8% tint the card backgrounds use. */
export const TINT_ALPHA = '17'

/** The 50% border of an unselected card. */
export const BORDER_ALPHA = '80'
