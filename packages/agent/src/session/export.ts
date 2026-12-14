import type { SessionState } from './state.js'

/**
 * Session export as Markdown (S-15 R19, card 核心补全 item 6): the backend
 * twin of `packages/web/src/chat/menu/buildSessionMarkdown.ts` — same
 * document skeleton (`# title`, the meta line, then one section per timeline
 * run, adjacent activity entries merged, reasoning collapsed into a
 * `<details>` block, checkboxes for question choices). The frontend renders
 * its labels through i18next; the server side uses the English strings of the
 * frontend `en` locale verbatim so both documents match. Structural
 * difference, fixed by the fold shape: the agent fold keeps approvals and
 * questions off the timeline, so their sections follow the timeline instead
 * of interleaving (see the card report).
 */

/** Session identity stamped into the document header (F2.14 shape). */
export interface SessionMarkdownMeta {
  title: string
  sessionId: string
  /** ISO timestamp of the export, rendered in the header line. */
  generatedAt: string
}

/** Quote every line — the reasoning block and `<details>` body marker. */
function quoteBlock(text: string): string {
  return text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
}

/** `<details>` block: collapsed by default, one line per source line. */
function collapsedBlock(summary: string, text: string): string {
  return `<details>\n<summary>${summary}</summary>\n\n${quoteBlock(text)}\n\n</details>`
}

function userSection(text: string): string {
  return ['## User', '', text].join('\n')
}

/**
 * One assistant message section over the message parts. The machine gives
 * each part (text, reasoning) its own `message.started` frame, so the caller
 * merges consecutive `message` timeline entries into one section — the same
 * per-message grouping the frontend `partIds` list produces.
 */
function assistantSection(state: SessionState, messageIds: readonly string[]): string {
  const blocks: string[] = []
  for (const messageId of messageIds) {
    for (const part of state.parts) {
      if (part.messageId !== messageId) continue
      if (part.part === 'reasoning') blocks.push(collapsedBlock('Reasoning', part.text))
      else blocks.push(part.text)
    }
  }
  return ['## Assistant', ...blocks].join('\n\n')
}

const STATUS_LABELS = {
  created: 'created',
  running: 'running',
  completed: 'completed',
  failed: 'failed',
} as const

function activityItem(state: SessionState, callId: string): string | null {
  const item = state.activity.find((candidate) => candidate.callId === callId)
  if (item === undefined) return null
  let line = `- \`${item.tool}\` ${item.target} · ${STATUS_LABELS[item.status]}`
  if (item.error !== null) line += ` — ${item.error.message}`
  return line
}

/** Activity run: consecutive activity timeline entries share one section. */
function activitySection(state: SessionState, callIds: readonly string[]): string {
  const items = callIds
    .map((callId) => activityItem(state, callId))
    .filter((item): item is string => item !== null)
  return ['## Activity', ...items].join('\n\n')
}

const DECISION_LABELS = {
  'allow-once': 'Allow once',
  'allow-always': 'Always allow for this project',
  deny: 'Deny',
} as const

const RESOLVED_BY_LABELS = {
  user: 'Decided by you',
  timeout: 'Timed out and closed as denied',
  cancel: 'Turn was cancelled; approval closed',
  // C34: a PermissionRequest hook auto-resolved the approval (hooks R15).
  hook: 'Resolved by hook',
} as const

function approvalItem(state: SessionState, approvalId: string): string | null {
  const approval = state.approvals.find((candidate) => candidate.approvalId === approvalId)
  return approval === undefined ? null : approvalLine(approval)
}

function approvalLine(approval: SessionState['approvals'][number]): string {
  let outcome = 'pending'
  if (approval.decision !== null) {
    outcome = DECISION_LABELS[approval.decision]
    if (approval.by !== null && approval.by !== 'user') outcome += ` · ${RESOLVED_BY_LABELS[approval.by]}`
  }
  return `- **${approval.title}** — ${approval.reason} · ${outcome}`
}

function questionSection(question: SessionState['questions'][number]): string {
  const lines = [`**${question.text}**`, '']
  const answeredIds = new Set(question.answer?.choiceIds ?? [])
  for (const choice of question.choices) {
    lines.push(answeredIds.has(choice.id) ? `- [x] ${choice.label}` : `- [ ] ${choice.label}`)
  }
  lines.push('')
  const answerTexts = (question.answer?.choiceIds ?? [])
    .map((choiceId) => question.choices.find((choice) => choice.id === choiceId)?.label)
    .filter((label): label is string => label !== undefined)
  const answer =
    answerTexts.length > 0 ? `Answer: ${answerTexts.join(', ')}` : 'Answer: unanswered'
  lines.push(answer)
  const freeText = question.answer?.text
  if (freeText !== undefined && freeText !== '') {
    lines.push(`Notes: ${freeText}`)
  }
  return lines.join('\n')
}

/**
 * Renders the folded state as the export document: `# title`, the meta line
 * `Exported {at} · session {id}`, then every timeline entry in order (user
 * and assistant messages each get a section; consecutive activity entries
 * share one). Approvals and questions follow as their own sections when the
 * session has any — the agent fold keeps them off the timeline.
 */
export function exportMarkdown(state: SessionState, meta: SessionMarkdownMeta): string {
  const head: string[] = ['# ' + meta.title, '', `Exported ${meta.generatedAt} · session ${meta.sessionId}`, '']
  const sections: string[] = []

  let index = 0
  while (index < state.timeline.length) {
    const entry = state.timeline[index]
    if (entry === undefined) break
    if (entry.kind === 'user') {
      sections.push(userSection(entry.text))
      index += 1
      continue
    }
    if (entry.kind === 'message') {
      const messageIds: string[] = []
      while (index < state.timeline.length) {
        const current = state.timeline[index]
        if (current === undefined || current.kind !== 'message') break
        messageIds.push(current.messageId)
        index += 1
      }
      sections.push(assistantSection(state, messageIds))
      continue
    }
    const run: string[] = []
    while (index < state.timeline.length) {
      const current = state.timeline[index]
      if (current === undefined || current.kind !== 'activity') break
      run.push(current.callId)
      index += 1
    }
    sections.push(activitySection(state, run))
  }

  if (state.approvals.length > 0) {
    sections.push(['## Approvals', ...state.approvals.map(approvalLine)].join('\n\n'))
  }
  if (state.questions.length > 0) {
    sections.push(['## Questions', ...state.questions.map(questionSection)].join('\n\n'))
  }

  return [...head, ...sections.flatMap((section) => [section, ''])].join('\n').replace(/\n+$/, '\n')
}
