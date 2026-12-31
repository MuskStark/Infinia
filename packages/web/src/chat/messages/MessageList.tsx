/*
 * Chat transcript (cards F2.3/F2.5/F2.6/F2.8/F2.9; frame anatomy revised by
 * card U9 / specs/web R95-R98; Cherry Studio message model): renders the
 * session timeline as one node per user message and ONE assistant frame per
 * turn (`turnGroups.ts` splits, this list renders). A frame carries exactly
 * ONE assistant header (avatar + name + model label, specs/web/SPEC.md R95)
 * at its top; below it the rows render in arrival order — content segments
 * (one `AssistantMessage` body each, parts in chronological order so every
 * reasoning toggle stays before the text that follows it), one tool card per
 * call (R97), the turn's error card when its turn failed (R98), approval
 * cards and question cards as full-width siblings — and the Cherry footer
 * once at the END of the frame: hover action bar (R96) + meta line (R95,
 * state phrases while live, tokens · tokens/s once settled — card U-C).
 *
 * Card U-C (Cherry MessageFrame `pt-2.5 pb-0`): one shared message rhythm — every message row
 * carries a 10px top padding and no bottom margin (the gap between two messages stacks to 20px);
 * the first stays flush at the list's own top padding. Frame rows sit in a 4px-apart flex column
 * (`gap-1`). Markdown is injected, not implemented (F2.4). Questions sharing an ask-user
 * `groupId` fold into ONE QuestionGroupCard placed at the first member's row (specs/web/SPEC.md
 * R2); questions without a group keep the single QuestionCard.
 *
 * Card U-F (Cherry composer overrides): a PENDING card no longer mounts here — an unresolved
 * approval or an unanswered question (single or group) lives in the composer slot until it
 * resolves, then appears in this list at its timeline position in its resolved state, exactly as below.
 *
 * Card U21 (specs/web/SPEC.md R151): the 消息设置 preferences act here — 使用衬线字体 flags the
 * list root (chat-prefs.css swaps the body font), Markdown 渲染输入消息 renders user messages
 * through the injected renderer, 思考内容自动折叠 seeds the reasoning blocks' default expansion,
 * and 对话导航按钮=对话锚点 floats an anchor rail (one stop per user message, sticky at the
 * column's right edge, clicking scrolls to the message).
 *
 * Durations prefer the view's own timestamps (`durationMs` / `startedAt`+`endedAt` of the
 * parts, F0.5) and fall back to the client-side wall-clock timer when a part carries none
 * (paused while the turn parks on an unresolved approval or an unanswered question — waiting
 * for the user is not the model running).
 *
 * Card V-G (specs/web R159): a `context.compacted` frame enters the timeline
 * as a `context-boundary` entry and renders here as the 清除上下文 divider
 * row (`ContextBoundaryRow`) between the frames it separates — a plain
 * non-interactive marker; the compaction notice above the composer coexists.
 *
 * Card W-B (specs/web R165 · E288; Cherry MessageVirtualList.tsx): the row
 * matrix moved to `MessageVirtualRows.tsx` and its virtualizer wrapper to
 * `useRowVirtualizer.ts`. ≤60 timeline nodes render this list's
 * pre-virtualisation DOM unchanged (the short-list exception every existing
 * query relies on); above the threshold only the mounted window renders,
 * with R40's pin, the R156 button (through the hook's scrollToIndex seam),
 * the R159 boundary rows, the anchor rail's queries and the per-row
 * animations all kept working on the mounted rows.
 *
 * Decision callbacks are injected; without them
 * the cards resolve to no-ops. The detail loader is injected too; the
 * built-in fallback reports "no detail yet" — the page derives the real
 * views from the completed step's `output` (chat/page ChatPage,
 * specs/tools/builtin.md). While the view grows (the R24 replay hydration
 * or live frames) the scroll container sticks to the bottom until the user
 * scrolls away (specs/web/SPEC.md R40, layout/scroll.ts).
 */
import { Fragment, useCallback, useMemo, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { partIdOf, type ApprovalOption, type MessagePart, type SessionView } from '@infinia/v2-client'
import type { BatchAnswerItem, QuestionAnswer } from '@infinia/v2-protocol'

import { ActivityCard, type ActivityCall, type ToolDetailData } from '../activity/index.js'
import { ApprovalCard } from '../cards/ApprovalCard.js'
import { approvalCardDataOf } from '../cards/approvalData.js'
import { QuestionCard } from '../cards/QuestionCard.js'
import { QuestionGroupCard } from '../cards/QuestionGroupCard.js'
import { SentChips } from '../composer/AttachmentChips.js'
import { LauncherCards } from '../mcp-apps/launcher.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { MessageAnchorRail, useStickToBottom } from './listPositions.js'
import { useMessageTranslate } from './translate.js'
import { AssistantFrameHeader, AssistantMessage, type AssistantOutcome } from './AssistantMessage.js'
import { ContextBoundaryRow, interleaveTimelineNodes, type TimelineNode } from './ContextBoundaryRow.js'
import { formatTokens, formatStamp, settledStampOf, tokensPerSecondOf } from './format.js'
import { ErrorBlock } from './ErrorBlock.js'
import {
  callOf,
  frameStateOf,
  frameTextOf,
  groupMembersOf,
  lastUserTurnIdOf,
  partsByIdOf,
  questionOf,
  type FrameState,
  type SegmentRow,
} from './frameData.js'
import { settledMsOf } from './grouping.js'
import { ActionBar, AssistantMeta } from './MessageFooter.js'
import { MessageVirtualRows, timelineNodeKey } from './MessageVirtualRows.js'
import { ReasoningBlock } from './ReasoningBlock.js'
import { ScrollToBottomButton } from './ScrollToBottomButton.js'
import { groupTimeline, type AssistantTurnGroup, type Row } from './turnGroups.js'
import { useRowVirtualizer } from './useRowVirtualizer.js'
import { UserMessage } from './UserMessage.js'

export interface MessageListProps {
  /** The folded session state; components never parse events themselves. */
  view: SessionView
  /**
   * Injected Markdown renderer for the assistant body (card F2.4). The second
   * argument is true while the text is still arriving (the R152 typewriter).
   */
  renderMarkdown: (text: string, streaming?: boolean) => ReactNode
  /** Assistant display name; defaults to the i18n name ("Infinia"). */
  assistantName?: string | undefined
  /** Model label shown in every assistant header; omitted when unknown. */
  model?: string | undefined
  /** Session id carried onto the Question projection; '' when unknown. */
  sessionId?: string | undefined
  /**
   * Resolves with the F2.7 detail object for an expanded tool card.
   * Defaults to a synchronous "no detail yet" derivation; the chat page
   * injects the loader that reads the step's completed `output`.
   */
  onLoadDetail?: ((callId: string) => Promise<ToolDetailData>) | undefined
  /** Approval decision; called with the approval id. Defaults to a no-op. */
  onResolveApproval?: ((approvalId: string, decision: ApprovalOption) => void) | undefined
  /** Question answer; called with the question id. Defaults to a no-op. */
  onAnswerQuestion?: ((questionId: string, answer: QuestionAnswer) => Promise<unknown> | void) | undefined
  /**
   * specs/web/SPEC.md R5: one ask-user group (shared `groupId`) submits in
   * ONE call — answered and skipped items. Defaults to a no-op.
   */
  onAnswerQuestions?: ((answers: readonly BatchAnswerItem[]) => Promise<unknown> | void) | undefined
  /**
   * Opens a file from an expanded card's search results (F2.7 route): called
   * with the match's path and 1-based line. Defaults to a no-op.
   */
  onOpenFile?: ((path: string, line: number) => void) | undefined
  /**
   * F2.13 遗留 edit-and-resend: called with the turn id, the edited text and
   * the editor's attachment list (R166). Without it no edit entry renders.
   * The page owns the POST and its failure toast.
   */
  onEditResend?: ((turnId: string, text: string, attachments: readonly string[]) => void) | undefined
  /** specs/http R43 〔2026-12-13 补〕: regenerate the turn (rewind + re-answer). */
  onRegenerate?: ((turnId: string) => void) | undefined
  /** The turn whose edit request is in flight (disables that editor). */
  editPendingTurnId?: string | null | undefined
  /**
   * Clipboard seam for the R96 copy actions; the page injects the Platform
   * port. Defaults to the browser clipboard.
   */
  onCopyText?: ((text: string) => void) | undefined
}

export function MessageList({
  view,
  renderMarkdown,
  assistantName,
  model,
  sessionId = '',
  onLoadDetail,
  onResolveApproval,
  onAnswerQuestion,
  onAnswerQuestions,
  onOpenFile,
  onEditResend,
  onRegenerate,
  editPendingTurnId = null,
  onCopyText,
}: MessageListProps): ReactNode {
  const { t, i18n } = useTranslation()
  // R151 ②: the 消息设置 preferences this list renders against.
  const markdownInput = useChatPrefsStore((state) => state.prefs.markdownInput)
  const thoughtAutoCollapse = useChatPrefsStore((state) => state.prefs.thoughtAutoCollapse)
  const serifFont = useChatPrefsStore((state) => state.prefs.serifFont)
  const live = (view.status === 'running' || view.status === 'awaiting-approval') && view.turnId !== null
  // Second walkthrough fix 2: an open turn parked on an unresolved approval is not finished —
  // its frame must not read as settled (R95 keeps the 等待你的批准 phrase in the meta line until it resolves).
  const awaitingApproval =
    live && view.status === 'awaiting-approval' && view.approvals.some((approval) => approval.resolution === undefined)
  const name = assistantName ?? t('app.chat.assistant.name')

  const anchorsOn = useChatPrefsStore((state) => state.prefs.navigation) === 'anchor'
  const listRootRef = useRef<HTMLDivElement | null>(null)
  // R40: stick to the bottom while the transcript grows (`listPositions.tsx`);
  // card V-C reads the pin for the floating scroll-to-bottom button (R156).
  const bottom = useStickToBottom(view, listRootRef)
  const partsById = useMemo(() => partsByIdOf(view), [view])

  const groups = useMemo(() => groupTimeline(view), [view])
  // Card V-G (R159): the timeline's context boundaries render between the groups; the
  // walk keeps every group's original index.
  const timelineNodes = useMemo(() => interleaveTimelineNodes(view, groups), [view, groups])

  // Card W-B (specs/web R165 · E288): above the 60-node threshold the row
  // matrix virtualises (useRowVirtualizer / MessageVirtualRows); below it the
  // rows render exactly as before the virtualisation. `nodeKeyAt` feeds the
  // virtualizer's getItemKey; the rows' React keys use the same
  // `timelineNodeKey` contract.
  const nodeKeyAt = (index: number): string => {
    const node = timelineNodes[index]
    return node === undefined ? String(index) : timelineNodeKey(node)
  }
  const rows = useRowVirtualizer(timelineNodes.length, listRootRef, nodeKeyAt)
  // Whether a node draws a row — renderNode's skip (an assistant frame with
  // neither rows nor a failure draws nothing), mirrored for the firstInList
  // index and the R156 button's has-content condition.
  const drawsRow = useCallback(
    (node: TimelineNode): boolean => {
      if (node.kind === 'context-boundary' || node.group.kind === 'user') return true
      return node.group.rows.length > 0 || (node.group.turnId !== '' && view.turnErrors[node.group.turnId] !== undefined)
    },
    [view.turnErrors],
  )
  const firstIndex = useMemo(() => timelineNodes.findIndex((node) => drawsRow(node)), [timelineNodes, drawsRow])

  // R96: the last assistant frame keeps its action bar visible without a hover (Cherry's
  // isLatestAssistantMessage); earlier frames fade in. A frame that only carries a failure
  // error still counts (R98 — the screenshot case: the model call fails before any content arrives).
  const lastAssistantIndex = useMemo(() => {
    let last = -1
    groups.forEach((group, index) => {
      if (group.kind !== 'assistant') return
      if (group.rows.length > 0 || (group.turnId !== '' && view.turnErrors[group.turnId] !== undefined)) {
        last = index
      }
    })
    return last
  }, [groups, view.turnErrors])

  // R40: stick-to-bottom while the view grows (see the header note). Without an injected loader
  // every card reports "no detail yet"; the chat page derives the real views from the step's `output`.
  const defaultLoadDetail = useCallback((_callId: string) => Promise.resolve<ToolDetailData>({ kind: 'none' }), [])
  const loadDetail = onLoadDetail ?? defaultLoadDetail

  // F2.13 遗留: the edit action rides the LAST user message only, and only while the session is
  // idle — the edit route answers 409 while busy (R31), so the affordance stays off when busy.
  const lastUserTurnId = useMemo(() => lastUserTurnIdOf(view), [view.timeline])
  const sessionIdle = view.status === 'idle' || view.status === 'cancelled'
  const canEdit = onEditResend !== undefined && sessionIdle && lastUserTurnId !== null
  const canRegenerate = onRegenerate !== undefined && sessionIdle && lastUserTurnId !== null
  // R96 修订: the assistant footer's translate seam (null outside an ApiProvider).
  const translateMessage = useMessageTranslate()

  const renderSegment = (row: SegmentRow, frame: FrameState): ReactNode => {
    const parts = row.partIds
      .map((partId) => partsById.get(partId))
      .filter((part): part is MessagePart => part !== undefined)
    if (parts.length === 0) return null
    const isLast = row === frame.lastSegmentRow
    // Body order inside a segment (specs/web R39): strictly chronological —
    // every part renders at its own arrival position, so a reasoning toggle
    // stays immediately before the text that follows it instead of being
    // hoisted above the whole segment.
    const body = parts.map((part) =>
      part.part === 'reasoning' ? (
        <ReasoningBlock
          // R151 ②: 思考内容自动折叠 off renders finished reasoning expanded;
          // the key remounts the blocks on a preference change so the new
          // default reaches already-rendered ones immediately.
          key={`${partIdOf(part)}:${thoughtAutoCollapse ? 'collapsed' : 'expanded'}`}
          text={part.text}
          streaming={live && !part.done}
          defaultExpanded={!thoughtAutoCollapse}
          durationMs={settledMsOf(part)}
          renderMarkdown={renderMarkdown}
        />
      ) : (
        <Fragment key={partIdOf(part)}>{part.text === '' ? null : renderMarkdown(part.text, live && !part.done)}</Fragment>
      ),
    )
    return (
      <AssistantMessage
        key={`segment:${row.partIds[0]}`}
        body={body}
        streaming={isLast && frame.turn.outcome === 'streaming'}
      />
    )
  }

  const renderRow = (row: Row, frame: FrameState): ReactNode => {
    switch (row.kind) {
      case 'segment':
        return renderSegment(row, frame)
      case 'activity': {
        const calls = row.callIds
          .map((callId) => callOf(view, callId))
          .filter((call): call is ActivityCall => call !== null)
        return (
          <ActivityCard
            key={`activity:${row.callIds[0]}`}
            calls={calls}
            onLoadDetail={loadDetail}
            onOpenFile={onOpenFile}
          />
        )
      }
      case 'approval': {
        const approval = approvalCardDataOf(view, row.approvalId)
        // Card U-F (Cherry PermissionRequestComposer): a PENDING approval
        // mounts in the composer slot, not here; only the resolved record
        // stays in the frame at its timeline position.
        if (approval === undefined || approval.resolution === undefined) return null
        return (
          <ApprovalCard
            key={`approval:${row.approvalId}`}
            approval={approval}
            onResolve={(decision) => {
              onResolveApproval?.(row.approvalId, decision)
            }}
          />
        )
      }
      case 'question': {
        const question = view.questions[row.questionId]
        if (question === undefined) return null
        // specs/web/SPEC.md R2: one ask-user group renders as ONE group card
        // at the first member's row; the other members render nothing here.
        // Questions without a group keep the single card (R1).
        if (question.groupId !== undefined) {
          const members = groupMembersOf(view, sessionId, question.groupId)
          if (members[0]?.id !== question.questionId) return null
          // Card U-F: a group with an open member collects answers in the
          // composer slot; the completed record stays in the transcript.
          if (members.some((member) => member.answer === undefined && member.skipped !== true)) return null
          return (
            <QuestionGroupCard
              key={`question-group:${question.groupId}`}
              questions={members}
              onAnswerQuestions={onAnswerQuestions}
            />
          )
        }
        // Card U-F: an unanswered question collects its answer in the
        // composer slot; the answered record stays in the transcript.
        if (question.answer === undefined && question.skipped !== true) return null
        return (
          <QuestionCard
            key={`question:${row.questionId}`}
            question={questionOf(question, sessionId)}
            onAnswer={(answer) => {
              onAnswerQuestion?.(row.questionId, answer)
            }}
          />
        )
      }
    }
  }

  // FrameState threads through the row renderer (a plain function, not a component) so segments know if they stream.

  const renderFrame = (group: AssistantTurnGroup, groupIndex: number, firstInList: boolean, rowKey: string): ReactNode => {
    // Turn-wide state (frameData.ts): the parts of every content segment
    // decide streaming vs settled, the settled duration sums the whole
    // group's parts, and a live turn parked on an unanswered question of
    // this group reads 等待你的回答 in the meta line (R95).
    const frame = frameStateOf(group, view, live, awaitingApproval, partsById)
    const segmentParts = frame.segmentParts
    const turn = frame.turn
    const durationMs = frame.durationMs
    const settled = turn.outcome !== 'streaming' && !awaitingApproval && !frame.awaitingAnswer
    const usage = group.turnId === '' ? undefined : view.turnUsage[group.turnId]
    const frameError = group.turnId === '' ? undefined : view.turnErrors[group.turnId]
    const stamp = settledStampOf(segmentParts)
    const barAlwaysVisible = groupIndex === lastAssistantIndex
    // Card U-C: settled speed over the settled duration (Cherry MessageTokens).
    const tokensPerSecond =
      usage === undefined || durationMs === undefined ? undefined : tokensPerSecondOf(usage.outputTokens, durationMs)
    return (
      <article
        key={rowKey}
        data-part="assistant-frame"
        data-turn-id={group.turnId}
        data-state={turn.outcome}
        // Card U-C rhythm (Cherry MessageFrame pt-2.5 pb-0): first frame flush.
        className={'group/frame relative flex w-full flex-col' + (firstInList ? '' : ' pt-2.5 pb-0')}
      >
        {/* R95: exactly ONE assistant header per turn frame, at its top. */}
        <AssistantFrameHeader name={name} model={model} timestampText={settled ? stamp : undefined} />
        {/* Card U-C (Cherry MessagePartsRenderer): rows 4px apart. */}
        <div className="flex flex-col gap-1">{group.rows.map((row) => renderRow(row, frame))}</div>
        {/* R98: the frame's own turn failed — the error card follows the content rows, before the footer.
            Card W-C (R160): the card reads the in-memory dismiss store with the (session, turn) ids. */}
        {frameError !== undefined ? <ErrorBlock error={frameError} sessionId={sessionId} turnId={group.turnId} /> : null}
        {/* R95: the footer renders once, after every content row of the frame. A frame with
            neither content segments nor a failure (activity-only turn start) draws no footer. */}
        {segmentParts.length > 0 || frameError !== undefined ? (
          <footer
            data-part="assistant-status"
            data-state={turn.outcome}
            className="ml-10 mt-1 flex min-h-[26px] items-center justify-between gap-1.5"
          >
            <div
              className={
                barAlwaysVisible
                  ? 'flex opacity-100'
                  : 'flex opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/frame:opacity-100'
              }
            >
              <ActionBar
                role="assistant"
                text={frameTextOf(segmentParts)}
                // The frame of the last turn carries the regenerate entry.
                regenerable={canRegenerate && group.turnId === lastUserTurnId}
                onRegenerate={() => {
                  if (lastUserTurnId !== null) onRegenerate?.(lastUserTurnId)
                }}
                onCopyText={onCopyText}
                onTranslate={translateMessage}
              />
            </div>
            <AssistantMeta
              outcome={turn.outcome}
              activePart={turn.activePart}
              awaitingApproval={awaitingApproval}
              awaitingAnswer={frame.awaitingAnswer}
              tokensText={usage === undefined ? undefined : formatTokens(usage.outputTokens, i18n.language)}
              tokensPerSecond={tokensPerSecond}
              usage={usage}
              modelLabel={model}
              durationMs={durationMs}
            />
          </footer>
        ) : null}
      </article>
    )
  }

  // Card W-B: the per-node render callback of the row matrix
  // (MessageVirtualRows): one user message, one assistant frame, or the R159
  // boundary marker — a plain function so the virtualised wrapper and the
  // short-list path render the identical element tree.
  const renderNode = (node: TimelineNode, firstInList: boolean): ReactNode => {
    if (node.kind === 'context-boundary') {
      return <ContextBoundaryRow key={timelineNodeKey(node)} />
    }
    const { group, index: groupIndex } = node
    if (group.kind === 'user') {
      const entry = group.entry
      // F2.11: attachment chips above the bubble (the stream carries ids).
      // TODO(F2.11): `mentions` chips need the client view to track them —
      // the reducer's user-message entry drops `mentions`.
      const editable = canEdit && entry.turnId === lastUserTurnId
      return (
        <UserMessage
          key={timelineNodeKey(node)}
          text={entry.text}
          notification={entry.origin === 'notification'}
          firstInList={firstInList}
          // R151 ②: Markdown 渲染输入消息 swaps the raw text for the injected
          // renderer's body.
          body={markdownInput ? <>{renderMarkdown(entry.text, false)}</> : undefined}
          timestampText={formatStamp(view.turnStartedAt[entry.turnId])}
          attachments={entry.attachments.length > 0 ? <SentChips attachments={entry.attachmentDetails ?? entry.attachments} /> : undefined}
          editAttachmentRefs={entry.attachmentDetails ?? entry.attachments}
          editable={editable}
          regenerable={canRegenerate && entry.turnId === lastUserTurnId}
          onRegenerate={
            canRegenerate && entry.turnId === lastUserTurnId
              ? () => { onRegenerate?.(entry.turnId) }
              : undefined
          }
          editPending={editPendingTurnId === entry.turnId}
          onEditResend={
            editable
              ? (text, attachments) => {
                  onEditResend?.(entry.turnId, text, attachments)
                }
              : undefined
          }
          onCopyText={onCopyText}
        />
      )
    }
    // R98: a frame whose turn failed before any content arrived still renders —
    // the header + error card + footer ARE the message (the reference
    // screenshot's case). An empty frame with neither rows nor a failure
    // draws nothing (drawsRow).
    if (!drawsRow(node)) return null
    return renderFrame(group, groupIndex, firstInList, timelineNodeKey(node))
  }

  return (
    // R127 ① (card R9.3): the list root IS the chat narrow column — centred, --chat-w content + 24px sides, 6px top / 12px bottom.
    // R151 ②: 使用衬线字体 flags the root; chat-prefs.css swaps the body font.
    <div
      data-part="message-list"
      ref={listRootRef}
      data-serif={serifFont ? 'true' : undefined}
      data-virtualized={rows.virtualiser !== null ? 'true' : undefined}
      className="mx-auto w-full max-w-[calc(var(--chat-w)_+_3rem)] box-border px-6 pt-1.5 pb-3"
    >
      <MessageAnchorRail groups={anchorsOn ? groups : null} listRootRef={listRootRef} virtualiser={rows.virtualiser} timelineNodes={timelineNodes} />
      {/* Card W-B (R165): the row matrix — full below the threshold, the virtual window above it. */}
      <MessageVirtualRows timelineNodes={timelineNodes} renderNode={renderNode} firstIndex={firstIndex} rows={rows} />
      {/* S-07 R35 (card R6.7): launcher cards ride after the last row — client-local state, mounted immediately. */}
      <LauncherCards />
      {/* Card V-C (R156 · E279): the floating 到底 button, only off the pin and only with content; the
          virtualised seam drives the scroller through the virtualizer's last row (useRowVirtualizer). */}
      {firstIndex !== -1 && !bottom.pinned ? (
        <ScrollToBottomButton onClick={rows.scrollToLastRow ?? bottom.scrollToBottom} />
      ) : null}
    </div>
  )
}
