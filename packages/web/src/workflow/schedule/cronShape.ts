/*
 * Basic cron shape check for the schedule create form (card F3.4). The server
 * owns the full validation (S-11 触发规则校验: segment count, bounds, `a-b/n`
 * lists) and answers 400 INVALID_BODY with `details.problems[]`; the client
 * only rejects expressions that are not five whitespace-separated segments so
 * obvious typos never leave the form. No cron library is installed.
 */
export type CronShapeProblem = 'shape'

/** null when the expression could be a five-field cron, otherwise the shape problem. */
export function cronShapeProblem(expr: string): CronShapeProblem | null {
  return /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(expr.trim()) ? null : 'shape'
}
