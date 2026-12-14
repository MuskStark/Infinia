/**
 * The message entries' budget gate (specs/workflow R20〔2026-12-13 补〕 wiring,
 * specs/http RULES R22): one injectable seam consulted before a message is
 * accepted — startTurn, steer, queue, editAndResend — using the SAME policy
 * and usage source as the workflow run gate. The composition root injects
 * `createBudgetCheck`; the agent core never reads settings or usage itself.
 */

/** The gate callback shape, shared with `WorkflowService`'s `checkBudget`. */
export type BudgetGate = () => boolean | Promise<boolean>

/**
 * Coded refusal (S-15 error table; `BUDGET_EXHAUSTED` maps to 429 in the
 * server layer). The message was accepted nowhere: no frame was written.
 */
export class BudgetExhaustedError extends Error {
  readonly code = 'BUDGET_EXHAUSTED'

  constructor(message: string) {
    super(message)
    this.name = 'BudgetExhaustedError'
  }
}

/**
 * Runs the gate and refuses when it is closed. A gate that is absent lets
 * the message through (the default composition wires none); a gate that
 * THROWS fails closed (R20: an unreadable usage source must not hand out an
 * unlimited budget). Async on purpose — the check reads settings and the
 * usage fold; two concurrent messages may both observe an open gate (the
 * machine's own guards still serialize the turns).
 */
export async function assertBudgetOpen(gate: BudgetGate | undefined, entry: string): Promise<void> {
  if (gate === undefined) return
  let open = false
  try {
    open = await gate()
  } catch {
    open = false
  }
  if (!open) {
    throw new BudgetExhaustedError(`the budget is exhausted: ${entry} was refused before any frame was written`)
  }
}
