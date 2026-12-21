// Session export as Markdown (card F2.14, R19): the local fallback for
// GET /sessions/:id/export, built from the folded SessionView so the file
// can never disagree with what the transcript shows. The timeline order is
// kept; consecutive activity / approval / question entries merge into one
// section with one list item per entry, so no timeline entry is dropped.
// Structural copy (section headings, status and decision labels) comes from
// i18next at call time; transcript text is rendered verbatim.
import i18next, { type TOptions } from 'i18next'
import type { SessionView, TimelineEntry } from '@infinia/v2-client'

/** Session identity stamped into the document header. */
export interface SessionMarkdownMeta {
  title: string
  sessionId: string
  /** ISO timestamp of the export, rendered in the header line. */
  generatedAt: string
}

const t = (key: string, options?: TOptions): string => i18next.t(key, options ?? {})

/** Blockquote of the reasoning text — the collapsed form is the caller's. */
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

function userSection(text: string, attachments: readonly string[]): string {
  const lines = [`## ${t('app.chat.menu.export.section.user')}`, '', text]
  if (attachments.length > 0) {
    lines.push('', `**${t('app.chat.menu.export.attachments')}**: ${attachments.map((path) => `\`${path}\``).join(', ')}`)
  }
  return lines.join('\n')
}

function messageSection(partIds: readonly string[], parts: SessionView['parts']): string {
  const blocks: string[] = []
  for (const partId of partIds) {
    const part = parts.find((candidate) => `${candidate.messageId}:${candidate.part}` === partId)
    if (part === undefined) continue
    if (part.part === 'reasoning') {
      blocks.push(collapsedBlock(t('app.chat.menu.export.reasoning'), part.text))
    } else {
      blocks.push(part.text)
    }
  }
  return [`## ${t('app.chat.menu.export.section.assistant')}`, ...blocks].join('\n\n')
}

const STATUS_KEYS = {
  created: 'app.chat.menu.export.status.created',
  running: 'app.chat.menu.export.status.running',
  completed: 'app.chat.menu.export.status.completed',
  failed: 'app.chat.menu.export.status.failed',
} as const

function activityItem(step: SessionView['activity'][number]): string {
  const status = t(STATUS_KEYS[step.status])
  let item = `- \`${step.tool}\` ${step.target} · ${status}`
  if (step.error !== undefined) item += ` — ${step.error.message}`
  return item
}

const DECISION_KEYS = {
  'allow-once': 'app.chat.approval.allowOnce',
  'allow-always': 'app.chat.approval.allowAlways',
  deny: 'app.chat.approval.deny',
} as const

const RESOLVED_BY_KEYS = {
  user: 'app.chat.approval.resolvedBy.user',
  timeout: 'app.chat.approval.resolvedBy.timeout',
  cancel: 'app.chat.approval.resolvedBy.cancel',
  // C34: a PermissionRequest hook auto-resolved the approval (hooks R15).
  hook: 'app.chat.approval.resolvedBy.hook',
} as const

function approvalItem(approval: SessionView['approvals'][number]): string {
  const resolution = approval.resolution
  let outcome = t('app.chat.menu.export.approval.pending')
  if (resolution !== undefined) {
    outcome = t(DECISION_KEYS[resolution.decision])
    if (resolution.by !== 'user') outcome += ` · ${t(RESOLVED_BY_KEYS[resolution.by])}`
  }
  return `- **${approval.title}** — ${approval.reason} · ${outcome}`
}

function questionSection(question: SessionView['questions'][string]): string {
  const lines = [`**${question.text}**`, '']
  const answeredIds = new Set(question.answer?.choiceIds ?? [])
  for (const choice of question.choices) {
    lines.push(answeredIds.has(choice.id) ? `- [x] ${choice.label}` : `- [ ] ${choice.label}`)
  }
  lines.push('')
  const answerTexts = (question.answer?.choiceIds ?? [])
    .map((choiceId) => question.choices.find((choice) => choice.id === choiceId)?.label)
    .filter((label): label is string => label !== undefined)
  const answer = answerTexts.length > 0
    ? `${t('app.chat.menu.export.answer')}: ${answerTexts.join(', ')}`
    : `${t('app.chat.menu.export.answer')}: ${t('app.chat.menu.export.question.pending')}`
  lines.push(answer)
  const freeText = question.answer?.text
  if (freeText !== undefined && freeText !== '') {
    lines.push(`${t('app.chat.menu.export.freeText')}: ${freeText}`)
  }
  return lines.join('\n')
}

/** The six content classes a run of one kind folds into. */
type RunKind = 'activity' | 'approval' | 'question'

/** Resolves one run entry to its list item, or null when the id dangles. */
function runItem(view: SessionView, entry: TimelineEntry): string | null {
  if (entry.kind === 'activity') {
    const step = view.activity.find((candidate) => candidate.callId === entry.callId)
    return step === undefined ? null : activityItem(step)
  }
  if (entry.kind === 'approval') {
    const approval = view.approvals.find((candidate) => candidate.approvalId === entry.approvalId)
    return approval === undefined ? null : approvalItem(approval)
  }
  if (entry.kind === 'question') {
    const question = view.questions[entry.questionId]
    return question === undefined ? null : questionSection(question)
  }
  return null
}

function runSection(kind: RunKind, view: SessionView, entries: TimelineEntry[]): string {
  const heading =
    kind === 'activity'
      ? t('app.chat.menu.export.section.activity')
      : kind === 'approval'
        ? t('app.chat.menu.export.section.approval')
        : t('app.chat.menu.export.section.question')
  const items = entries
    .map((entry) => runItem(view, entry))
    .filter((item): item is string => item !== null)
  return [`## ${heading}`, ...items].join('\n\n')
}

/**
 * Renders the folded view as a Markdown log: `# title`, a metadata line,
 * then every timeline entry in order (the context boundary markers skipped,
 * specs/web R159). User messages and assistant messages each get a section;
 * adjacent activity / approval / question entries share one section so the
 * list stays readable without dropping entries.
 */
export function buildSessionMarkdown(view: SessionView, meta: SessionMarkdownMeta): string {
  const lines: string[] = [`# ${meta.title}`, '', t('app.chat.menu.export.meta', { at: meta.generatedAt, id: meta.sessionId }), '']
  const sections: string[] = []

  let index = 0
  while (index < view.timeline.length) {
    const entry = view.timeline[index]
    if (entry === undefined) break
    if (entry.kind === 'user-message') {
      sections.push(userSection(entry.text, entry.attachments))
      index += 1
      continue
    }
    if (entry.kind === 'message') {
      sections.push(messageSection(entry.partIds, view.parts))
      index += 1
      continue
    }
    // Card V-G (specs/web R159): the context boundary is the transcript's
    // visual divider, not exportable content — the log skips it.
    if (entry.kind === 'context-boundary') {
      index += 1
      continue
    }
    const kind: RunKind = entry.kind
    const run: TimelineEntry[] = []
    while (index < view.timeline.length) {
      const current = view.timeline[index]
      if (current === undefined || current.kind !== kind) break
      run.push(current)
      index += 1
    }
    sections.push(runSection(kind, view, run))
  }

  return [...lines, ...sections.flatMap((section) => [section, ''])].join('\n').replace(/\n+$/, '\n')
}

/** Sanitized download name: the title when it survives, else the session id. */
export function exportFilename(title: string, sessionId: string): string {
  const base = title.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '')
  return `${base === '' ? sessionId : base}.md`
}
