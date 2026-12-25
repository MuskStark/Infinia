/*
 * ChatComposer (cards F2.10 + F2.11 + F2.13 wiring): the real composer
 * container mounted into the layout's composer slot. It owns
 *
 * - the per-session draft (`draftStore`; the new-session page uses 'new'),
 * - attachment uploads through an injectable `AttachmentUploader` (default:
 *   the host-bootstrap XHR adapter of xhrUpload.ts — fetch has no upload
 *   progress), chips carrying the three upload states,
 * - the `@` (workspace files, first 200) and `/` (enabled skills) panels with
 *   keyboard selection via `Composer.interceptKeyDown`; a confirmed pick
 *   leaves a reference chip whose value rides the message's `mentions`,
 * - the queue strip: PATCH/DELETE/steer on the three chip actions, hiding a
 *   chip locally after steer/drop succeeds (those routes emit no events), and
 * - the submit flow: on `/` it creates the session first, navigates to
 *   /sessions/:id, then posts the message (a send failure after a successful
 *   create still navigates and toasts, restoring the text into the new
 *   session's draft); on a session it posts with `mode: 'queue'` while a turn
 *   is running. Done attachments go out as `attachments`, references as
 *   `mentions`,
 * - and the stop flow: Esc or the stop button while a turn runs posts
 *   `POST /sessions/:id/cancel`; a failure only toasts,
 * - and since card U-F (Cherry composer overrides) the pending-request slot:
 *   while the session carries an unresolved approval or an unanswered
 *   question, the oldest one replaces the box entirely (PendingRequestSlot —
 *   no textarea, toolbar or context ring); decisions ride the same
 *   approval/question routes the transcript cards use, toasting only on a
 *   failure. Nothing pending → the box returns unchanged, draft preserved.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ApprovalOption, SessionStatus } from '@infinia/v2-client'
import type { Attachment, BatchAnswerItem, QuestionAnswer } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { Composer, type ComposerDisabledReason } from './Composer.js'
import { ContextCompactionNotice, ContextUsageControl } from './ContextUsage.js'
import { ComposerChips, type ComposerChip, type ReferenceChip, type UploadChip } from './AttachmentChips.js'
import { PendingRequestSlot } from './PendingRequestSlot.js'
import { oldestPendingRequestOf } from './pendingRequests.js'
import { PromptSuggestionGhost } from './PromptSuggestionGhost.js'
import { handleSuggestionKeyDown, usePromptSuggestion } from './usePromptSuggestion.js'
import { TriggerPanel, type TriggerItem } from './TriggerPanel.js'
import { detectTrigger } from './detectTrigger.js'
import { useEnabledSkills, useWorkspaceFiles } from './usePanelData.js'
import { createXhrUploader, type AttachmentUploader } from './xhrUpload.js'
import { useAttachmentDrafts } from './useAttachmentDrafts.js'
import { QueueStrip } from './QueueStrip.js'
import { scrollToBottom } from '../layout/scroll.js'
import { useMcpAppEntries, useMcpAppLauncherStore } from '../mcp-apps/launcher.js'
import { useApi } from '../session/api.js'
import { chatPrefsToClientKeys, useChatPrefsStore } from '../../state/chatPrefs.js'
import { CLIENT_KEYS, patchClientKeys } from '../../settings/clientSettings.js'
import { NEW_SESSION_DRAFT_ID, draftOf, useDraftStore } from '../session/draftStore.js'
import { SESSIONS_QUERY_KEY, useChatSettingsQuery, useSessionQuery } from '../session/queries.js'
import { useSessionView, useSessionViewHydrated } from '../session/viewStore.js'
import { useClientPreferences } from '../../settings/queries.js'
import { usePlatform } from '../../platform/PlatformProvider.js'
import { readHostBootstrap } from '../../app/host.js'

export interface ChatComposerProps {
  /** The routed session id, or `null` on the new-session page. */
  sessionId: string | null
  /** Upload adapter override (hosts/tests); default: host-bootstrap XHR uploader. */
  uploader?: AttachmentUploader | undefined
}

const WRAP_CLASS =
  'pointer-events-none shrink-0 bg-gradient-to-b from-transparent to-[color:var(--bg)] pt-4'

/** The Composer prop expects the protocol's three statuses; the view adds `cancelled`. */
function composerStatusOf(viewStatus: SessionStatus): 'idle' | 'running' | 'awaiting-approval' {
  return viewStatus === 'cancelled' ? 'idle' : viewStatus
}

export function ChatComposer({ sessionId, uploader }: ChatComposerProps): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const toast = useToast()
  const api = useApi()
  const platform = usePlatform()
  const queryClient = useQueryClient()

  const draftKey = sessionId ?? NEW_SESSION_DRAFT_ID
  const drafts = useDraftStore((state) => state.drafts)
  const setDraft = useDraftStore((state) => state.setDraft)
  const draft = draftOf(drafts, draftKey)

  const view = useSessionView(sessionId)
  const sessionQuery = useSessionQuery(sessionId)
  const chatSettingsQuery = useChatSettingsQuery()
  const session = sessionId === null ? null : (sessionQuery.data ?? null)

  const resolveUploader = useMemo(() => {
    if (uploader !== undefined) return uploader
    const host = readHostBootstrap()
    return createXhrUploader({ baseUrl: host.baseUrl, token: host.token })
  }, [uploader])

  // — Attachment chips 〔2026-12-13 补 · 代码审查〕: the draft (chips, files,
  // abort handles, attachment ids) lives in the module-level
  // attachmentDraftStore keyed per session (useAttachmentDrafts), so
  // switching sessions keeps it; unmounting aborts in-flight uploads and
  // marks them failed.
  const attachments = useAttachmentDrafts(draftKey, resolveUploader, (attachmentId) => {
    api.uploads.deleteUpload(attachmentId).catch(() => {})
  })
  const { chips, references, draftState, addFiles, retryUpload, removeChip, removeReference } = attachments

  const pickFiles = (): void => {
    void platform.pickFiles({ multiple: true }).then((files) => {
      if (files.length > 0) addFiles(files)
    })
  }

  // — Reference chips and the @ / / panels —
  const trigger = detectTrigger(draft)
  const mentionQuery = useWorkspaceFiles(trigger?.kind === 'mention', sessionId)
  const skillQuery = useEnabledSkills(trigger?.kind === 'skill')
  const [activeIndex, setActiveIndex] = useState(0)
  const [dismissed, setDismissed] = useState(false)

  const panelItems: TriggerItem[] = useMemo(() => {
    if (trigger === null) return []
    const query = trigger.query.toLowerCase()
    const source = trigger.kind === 'mention' ? (mentionQuery.data ?? []) : (skillQuery.data ?? [])
    return source.filter((item) => item.label.toLowerCase().includes(query) || item.id.toLowerCase().includes(query))
  }, [trigger, mentionQuery.data, skillQuery.data])

  // A new or edited trigger token restarts the highlight and re-opens a
  // panel the user dismissed for a previous token.
  useEffect(() => {
    setActiveIndex(0)
    setDismissed(false)
  }, [trigger?.kind, trigger?.query])

  const confirmPick = (index: number): void => {
    const item = panelItems[index]
    if (item === undefined || trigger === null) return
    attachments.addReference(item)
    // Drop the trailing trigger token; the chip carries the reference now.
    setDraft(draftKey, draft.slice(0, draft.length - trigger.token.length))
  }

  const allChips: ComposerChip[] = chips

  const panelOpen = dismissed === false && trigger !== null && panelItems.length > 0

  const suggestion = usePromptSuggestion({
    sessionId, draft, view,
    hydrated: useSessionViewHydrated(sessionId),
    enabled: useChatPrefsStore((state) => state.prefs.promptSuggestion),
    fetchSuggestion: (id, signal) => api.sessions.suggest(id, { signal }).then((answer) => answer.text),
  })

  const interceptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!panelOpen) {
      // R161: the ghost's keys; the panel's own keys keep coming first.
      return handleSuggestionKeyDown(event, {
        text: suggestion.text, draftEmpty: draft === '', panelOpen,
        // Composer's own guard already returns on composition; the event's
        // flag keeps the handler's contract honest (R161: IME keys are the
        // input method's, never the ghost's).
        composing: event.nativeEvent.isComposing,
        accept: (text) => { setDraft(draftKey, text) },
        dismiss: suggestion.dismiss,
      })
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, panelItems.length - 1))
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      confirmPick(activeIndex)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setDismissed(true)
      return true
    }
    return false
  }

  // — Submit: attachments → `attachments`, reference values → `mentions` —
  const bodyOf = (text: string): { text: string; attachments?: string[]; mentions?: string[] } => {
    const ids = draftState.chips
      .filter((chip): chip is UploadChip => chip.kind === 'upload' && chip.state === 'done')
      .map((chip) => draftState.attachmentIds.get(chip.key))
      .filter((id): id is string => id !== undefined)
    const mentions = draftState.chips
      .filter((chip): chip is ReferenceChip => chip.kind === 'reference')
      .map((chip) => chip.value)
    return {
      text,
      ...(ids.length > 0 ? { attachments: ids } : {}),
      ...(mentions.length > 0 ? { mentions } : {}),
    }
  }

  const clearSentChips = attachments.clearSentChips

  // R151 ② (specs/web/SPEC.md): 发送后滚动到最新消息 — a successful send
  // brings the transcript back to its bottom (the R40 pin only keeps the
  // bottom while it is armed; this covers the user who scrolled away).
  const scrollOnSend = useChatPrefsStore((state) => state.prefs.scrollOnSend)
  const scrollTranscriptToBottom = (): void => {
    if (!scrollOnSend) return
    const region = document.querySelector('[data-slot="messages"]')
    if (region instanceof HTMLElement) scrollToBottom(region)
  }

  const submit = (text: string): void => {
    if (sessionId === null) {
      // New session: create first, navigate, then post (order per card F2.13
      // wiring). A create failure keeps the draft on `/`; a send failure after
      // a successful create still navigates and toasts, restoring the text
      // into the new session's draft.
      api.sessions
        .createSession({})
        .then((created) => {
          // §9.4 fix 2: refresh the shared sessions list so the tab bar and
          // the sidebar resolve the new session's title instead of a raw id.
          void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
          void navigate({ to: '/sessions/$id', params: { id: created.id } })
          clearSentChips() // the chips went with this message
          api.sessions
            .sendMessage(created.id, bodyOf(text))
            .then(() => {
              scrollTranscriptToBottom()
            })
            .catch(() => {
              toast.error(t('app.chat.attach.sendFailed'))
              setDraft(created.id, text)
            })
        })
        .catch(() => {
          toast.error(t('app.chat.attach.createFailed'))
          setDraft(draftKey, text)
        })
      return
    }
    const running = view.status === 'running'
    api.sessions
      .sendMessage(sessionId, {
        ...bodyOf(text),
        ...(running ? { mode: 'queue' as const } : {}),
      })
      .then(() => {
        clearSentChips()
        scrollTranscriptToBottom()
      })
      .catch(() => {
        toast.error(t('app.chat.attach.sendFailed'))
        setDraft(sessionId, text)
      })
  }

  // Turn cancel (stop button / Esc while running): POST …/cancel. A failure
  // only toasts — the event stream stays the truth about the turn's state.
  // One in-flight cancel at a time: a second stop aborts the first request,
  // and an aborted request never toasts.
  const cancelRef = useRef<AbortController | null>(null)

  const onStop = (): void => {
    if (sessionId === null) return
    cancelRef.current?.abort()
    const controller = new AbortController()
    cancelRef.current = controller
    api.sessions.cancelTurn(sessionId, { signal: controller.signal }).catch(() => {
      if (controller.signal.aborted) return
      toast.error(t('app.chat.cancel.failed'))
    })
  }

  // — Queue strip wiring (R10): edit/drop/steer. Steer and drop answer 204
  // without events, so a succeeded call hides the chip locally until the
  // view's queue catches up (the effect below drops the hidden id once the
  // entry is gone). PATCH's 200 also fires no event, so the edited text is
  // kept as a display override until the entry leaves the queue. —
  const [hiddenTurnIds, setHiddenTurnIds] = useState<ReadonlySet<string>>(new Set())
  const [editedTexts, setEditedTexts] = useState<Readonly<Record<string, string>>>({})

  useEffect(() => {
    const present = new Set(view.queue.map((turn) => turn.turnId))
    setHiddenTurnIds((previous) => {
      const next = new Set([...previous].filter((id) => present.has(id)))
      return next.size === previous.size ? previous : next
    })
    setEditedTexts((previous) => {
      const next = Object.fromEntries(Object.entries(previous).filter(([id]) => present.has(id)))
      return Object.keys(next).length === Object.keys(previous).length ? previous : next
    })
  }, [view.queue])

  const editQueued = (turnId: string, text: string): void => {
    if (sessionId === null) return
    api.sessions
      .updateQueuedTurn(sessionId, turnId, { text })
      .then(() => {
        setEditedTexts((current) => ({ ...current, [turnId]: text }))
      })
      .catch(() => {
        toast.error(t('app.chat.queue.actionFailed'))
      })
  }
  const dropQueued = (turnId: string): void => {
    if (sessionId === null) return
    api.sessions
      .dropQueuedTurn(sessionId, turnId)
      .then(() => {
        setHiddenTurnIds((current) => new Set([...current, turnId]))
      })
      .catch(() => {
        toast.error(t('app.chat.queue.actionFailed'))
      })
  }
  const steerQueued = (turnId: string): void => {
    if (sessionId === null) return
    api.sessions
      .steerQueuedTurn(sessionId, turnId)
      .then(() => {
        setHiddenTurnIds((current) => new Set([...current, turnId]))
      })
      .catch(() => {
        toast.error(t('app.chat.queue.actionFailed'))
      })
  }

  // — Disabled states — Card U-F: an outstanding approval or question no
  // longer grays the box — the pending card replaces it (see the render);
  // the only in-place disabled reason left is the missing model.
  const hasModel = (session?.model ?? chatSettingsQuery.data?.defaultModelId ?? null) !== null
  const disabledReason: ComposerDisabledReason | null = hasModel ? null : 'no-model'

  // — Pending requests (card U-F): the oldest unresolved approval or
  // unanswered question occupies the composer slot as a card. Decisions ride
  // the routes ChatPage wires for the transcript cards; a failure only
  // toasts — the event stream stays the truth about the resolution.
  const pending = oldestPendingRequestOf(view)
  const resolveApproval = (approvalId: string, decision: ApprovalOption): void => {
    api.approvals.resolveApproval(approvalId, { decision }).catch(() => {
      toast.error(t('app.chat.approval.resolveFailed'))
    })
  }
  const answerQuestion = (questionId: string, answer: QuestionAnswer): Promise<unknown> =>
    api.approvals.answerQuestion(questionId, answer).catch((error: unknown) => {
      toast.error(t('app.chat.question.answerFailed'))
      throw error
    })
  const answerQuestions = (answers: readonly BatchAnswerItem[]): Promise<unknown> =>
    api.approvals.answerQuestions(answers).catch((error: unknown) => {
      toast.error(t('app.chat.question.answerFailed'))
      throw error
    })

  // §9.4 遗留: general.sendKey (client group) decides whether Enter or
  // Ctrl/⌘+Enter sends; unset reads as the default 'enter'.
  const clientSettingsQuery = useClientPreferences(api)
  const sendKey = clientSettingsQuery.data?.sendKey ?? 'enter'
  // R151 ②: 上下文用量显示格式 rides the chatPrefs store (exact = counts).
  const contextUsageFormat = useChatPrefsStore((state) => state.prefs.contextUsageFormat)

  // R155: the composer's custom height — read back from the chatPrefs store
  // (boot-synced from the client group), written the same R151 seam as the
  // settings rows: store first, then the wholesale client PATCH; a failed
  // save only toasts, the local choice stands.
  const composerHeight = useChatPrefsStore((state) => state.prefs.composerHeight)
  const setPrefs = useChatPrefsStore((state) => state.setPrefs)
  const changeComposerHeight = (height: number | null): void => {
    setPrefs({ composerHeight: height })
    patchClientKeys(api, chatPrefsToClientKeys({ composerHeight: height })).catch(() => {
      toast.error(t('app.chat.composer.heightSaveFailed'))
    })
  }

  // specs/settings R34 / specs/web R149 〔2026-12-13 补 · 代码审查〕: the
  // web-search globe is live once a SearXNG provider is configured; the
  // toggle persists client.webSearch.enabled (the search adapter route
  // applies it per request — no restart).
  const webSearch = clientSettingsQuery.data?.webSearch ?? null
  const toolbarWebSearch = {
    configured: webSearch !== null,
    enabled: webSearch?.enabled ?? true,
    onToggle: (next: boolean): void => {
      const baseUrl = webSearch?.baseUrl ?? ''
      patchClientKeys(api, { [CLIENT_KEYS.webSearch]: { baseUrl, enabled: next } }).catch(() => {
        toast.error(t('app.chat.webSearch.toggleFailed'))
      })
    },
  }

  // S-07 R35 (card R6.7): the「工具」menu opens an App without the model —
  // selecting an entry appends a launcher card at the end of the message flow.
  const mcpAppEntries = useMcpAppEntries()
  const addMcpAppLauncher = useMcpAppLauncherStore((state) => state.add)

  return (
    <div data-slot="composer-wrap" data-part="chat-composer" className={WRAP_CLASS}>
      {/* R127 ②: the layout's narrow column is the only width cap — the
          compaction notice, the queue strip and the box all span its content. */}
      <div className="w-full">
        <ContextCompactionNotice compacted={view.lastCompaction !== null} />
        <QueueStrip
          queue={view.queue}
          hiddenTurnIds={hiddenTurnIds}
          editedTexts={editedTexts}
          onEdit={editQueued}
          onDrop={dropQueued}
          onSteer={steerQueued}
        />
      </div>
      {pending !== null ? (
        // Card U-F (Cherry PermissionRequestComposer): the pending card IS
        // the composer — no textarea, toolbar or context ring until the
        // queue empties. The notice and the queue strip stay above (§3).
        <PendingRequestSlot
          view={view}
          sessionId={sessionId}
          pending={pending}
          onResolveApproval={resolveApproval}
          onAnswerQuestion={answerQuestion}
          onAnswerQuestions={answerQuestions}
        />
      ) : (
        <div className="relative w-full">
          {panelOpen && trigger !== null ? (
            <div className="pointer-events-auto">
              <TriggerPanel kind={trigger.kind} items={panelItems} activeIndex={activeIndex} onPick={confirmPick} />
            </div>
          ) : null}
          <Composer
            value={draft}
            onChange={(text) => {
              setDraft(draftKey, text)
            }}
            onSubmit={submit}
            onStop={onStop}
            status={composerStatusOf(view.status)}
            disabledReason={disabledReason}
            sendKey={sendKey}
            // R161: the placeholder stays suppressed while the ghost shows.
            placeholder={suggestion.text !== '' ? '' : undefined}
            onIntakeFiles={addFiles}
            composerHeight={composerHeight}
            onComposerHeightChange={changeComposerHeight}
            onSendRejected={(reason) => {
              if (reason === 'empty') toast.error(t('app.chat.composer.send.empty'))
            }}
            onOpenSettings={() => {
              void navigate({ to: '/settings/$section', params: { section: 'chat' } })
            }}
            topSlot={
              <ComposerChips
                chips={allChips}
                onRemove={(key) => {
                  if (references.some((candidate) => candidate.key === key)) removeReference(key)
                  else removeChip(key)
                }}
                onRetry={retryUpload}
              />
            }
            contextUsage={
              <ContextUsageControl
                usedTokens={view.usage.inputTokens}
                windowTokens={view.usage.contextWindow ?? 0}
                busy={view.status === 'running'}
                format={contextUsageFormat}
              />
            }
            interceptKeyDown={interceptKeyDown}
            toolbar={{
              webSearch: toolbarWebSearch,
              onPickFiles: pickFiles,
              onPickImages: pickFiles,
              onTrigger: (kind) => {
                // The「＋」menu's two entries (specs/web R99): appending the
                // trigger char to the draft opens the existing F2.11 panel.
                setDraft(draftKey, draft + (kind === 'skill' ? '/' : '@'))
              },
              apps: mcpAppEntries,
              onOpenApp: (entry) => {
                addMcpAppLauncher(entry)
              },
            }}
          />
          {suggestion.text !== '' ? <PromptSuggestionGhost text={suggestion.text} acceptLabel={t('app.chat.composer.suggestion.accept')} /> : null}
        </div>
      )}
    </div>
  )
}
