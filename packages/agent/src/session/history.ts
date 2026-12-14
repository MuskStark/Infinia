import type { ChatMessage, Event, JsonValue } from '@infinia/v2-protocol'

import type { ActivityItem, SessionState, TimelineEntry } from './state.js'

/** The content parts an assistant history message may carry (S-06 R15). */
type AssistantContent = Extract<ChatMessage, { role: 'assistant' }>['content']
/** One `message` timeline entry (the per-step block elements). */
type MessageEntry = Extract<TimelineEntry, { kind: 'message' }>

/**
 * Conversation assembly from the folded session state (S-01 R4a: "消息序列 =
 * 日志折叠出的对话内容 … 顺序即 seq 序"). Walks the timeline — one entry per
 * user input, assistant message and tool call — and rebuilds the normalized
 * messages: the user bubble, then each model step. A step that ends in tool
 * calls (S-06 R15) replays as ONE assistant message — the step's reasoning
 * first (if any), its answer text (if non-empty), then every tool call —
 * followed by one `tool` message per call in order; a final step without tool
 * calls replays as a plain text message and its reasoning stays out. Tool
 * calls with no folded `ActivityItem` (possible after recovery) keep the
 * one-assistant-message-per-call shape. This is the seed the turn machine
 * gets on recovery/fork/edit (`initialHistory`) and the working set the
 * compaction checkpoint folds (S-05). Pure: reads only the fold result.
 */
export function historyFromState(state: SessionState): ChatMessage[] {
  const messages: ChatMessage[] = []
  for (let index = 0; index < state.timeline.length; index++) {
    const entry = state.timeline[index]
    if (entry === undefined) continue
    if (entry.kind === 'user') {
      messages.push({ role: 'user', content: [{ type: 'text', text: entry.text }] })
      continue
    }
    if (entry.kind === 'activity') {
      // Tool call without preceding message entries (possible after recovery):
      // one assistant message per call, as before reasoning replay existed.
      const call = state.activity.find((item) => item.callId === entry.callId)
      if (call === undefined) continue
      messages.push({ role: 'assistant', content: [toolCallPartOf(call)] })
      messages.push({ role: 'tool', content: [toolResultPartOf(call)] })
      continue
    }
    // entry.kind === 'message': collect this run of consecutive message
    // entries — one model step may stream reasoning and text as separate parts.
    const block: MessageEntry[] = [entry]
    while (state.timeline[index + 1]?.kind === 'message') {
      index += 1
      const next = state.timeline[index]
      if (next === undefined || next.kind !== 'message') break
      block.push(next)
    }
    if (state.timeline[index + 1]?.kind !== 'activity') {
      // Final step: only the answer text replays; the reasoning of a step
      // without tool calls is not representable and stays out (S-06 R15).
      const text = partsOf(state, block, 'text')
      if (text.length > 0) {
        messages.push({ role: 'assistant', content: [{ type: 'text', text }] })
      }
      continue
    }
    // Tool-call step: every following activity entry is part of the SAME step,
    // so all its calls share one assistant message (the wire format requires
    // reasoning + text + tool_calls in one message, S-06 R15/E26).
    const callIds: string[] = []
    while (state.timeline[index + 1]?.kind === 'activity') {
      index += 1
      const activity = state.timeline[index]
      if (activity !== undefined && activity.kind === 'activity') callIds.push(activity.callId)
    }
    const calls = callIds
      .map((callId) => state.activity.find((item) => item.callId === callId))
      .filter((call): call is ActivityItem => call !== undefined)
    if (calls.length === 0) {
      // No folded call survived (recovery edge): degrade to the plain text
      // path — reasoning attaches only to messages that carry tool calls.
      const text = partsOf(state, block, 'text')
      if (text.length > 0) {
        messages.push({ role: 'assistant', content: [{ type: 'text', text }] })
      }
      continue
    }
    const reasoning = partsOf(state, block, 'reasoning')
    const text = partsOf(state, block, 'text')
    const content: AssistantContent = [
      ...(reasoning.length > 0 ? [{ type: 'reasoning' as const, text: reasoning }] : []),
      ...(text.length > 0 ? [{ type: 'text' as const, text }] : []),
      ...calls.map((call) => toolCallPartOf(call)),
    ]
    messages.push({ role: 'assistant', content })
    for (const call of calls) {
      messages.push({ role: 'tool', content: [toolResultPartOf(call)] })
    }
  }
  return messages
}

/** Texts of one part kind across the step's message ids in timeline order, joined. */
function partsOf(
  state: SessionState,
  block: readonly MessageEntry[],
  part: 'text' | 'reasoning',
): string {
  const texts: string[] = []
  for (const entry of block) {
    for (const candidate of state.parts) {
      if (candidate.messageId === entry.messageId && candidate.part === part) texts.push(candidate.text)
    }
  }
  return texts.join('')
}

/** The `tool_call` part of one folded tool call. */
function toolCallPartOf(call: ActivityItem): {
  type: 'tool_call'
  callId: string
  name: string
  arguments: Record<string, JsonValue>
} {
  // Model tool-call arguments arrive as parsed JSON, so the record cast is
  // safe; a non-object argument payload degrades to an empty object.
  return {
    type: 'tool_call',
    callId: call.callId,
    name: call.tool,
    arguments: isRecord(call.input) ? (call.input as Record<string, JsonValue>) : {},
  }
}

/** The paired `tool_result` part of one folded tool call (S-02/S-05 R13). */
function toolResultPartOf(call: ActivityItem): {
  type: 'tool_result'
  callId: string
  content: { type: 'text'; text: string }[]
  isError: boolean
} {
  if (call.status === 'completed') {
    const text =
      typeof call.output === 'string' ? call.output : JSON.stringify(call.output ?? null)
    return { type: 'tool_result', callId: call.callId, content: [{ type: 'text', text }], isError: false }
  }
  const text =
    call.error?.message ?? (call.status === 'failed' ? 'tool call failed' : 'tool call was interrupted')
  return { type: 'tool_result', callId: call.callId, content: [{ type: 'text', text }], isError: true }
}

function isRecord(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The `turn.started` with `input` of exactly this turn, latest occurrence
 * first (S-01 R20: the edit-and-resend target). `undefined` when the turn
 * never carried user input in this log.
 */
export function findStartedWithInput(
  frames: readonly Event[],
  turnId: string,
): Extract<Event, { type: 'turn.started' }> | undefined {
  for (let index = frames.length - 1; index >= 0; index--) {
    const frame = frames[index]
    if (frame === undefined || frame.type !== 'turn.started') continue
    if (frame.turnId !== turnId || frame.payload.input === undefined) continue
    return frame
  }
  return undefined
}
