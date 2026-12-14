/*
 * Approval mounting glue shared by the transcript and the composer slot
 * (card U-F; extracted from MessageList's approval row when the pending
 * cards moved into the slot): enriches a folded `approvals` entry with the
 * paused step's tool name, effect and input, so the card localizes its
 * title and reason instead of showing the server's English developer
 * messages (§9.4 walkthrough fix 3) and the plan card reads `input.plan`
 * off an exit-plan-mode approval (specs/web R12, card W2).
 *
 * Pure over the SessionView; the card components stay props-driven.
 */
import type { SessionView } from '@infinia/v2-client'

import type { ApprovalCardData } from './ApprovalCard.js'

/** The enriched card data of one approval, or undefined when unknown. */
export function approvalCardDataOf(view: SessionView, approvalId: string): ApprovalCardData | undefined {
  const approval = view.approvals.find((candidate) => candidate.approvalId === approvalId)
  if (approval === undefined) return undefined
  const step = view.activity.find((candidate) => candidate.callId === approval.callId)
  return {
    ...approval,
    ...(step === undefined
      ? {}
      : {
          tool: step.tool,
          effect: step.effect,
          ...(step.input !== undefined ? { toolInput: step.input } : {}),
        }),
  }
}
