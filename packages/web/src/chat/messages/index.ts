// Public surface of the chat message components (cards F2.3 user/assistant
// text and F2.5 reasoning block; frame anatomy revised by card U9). Markdown
// rendering is injected by the caller; nothing here parses protocol events —
// input is a SessionView.
export {
  AssistantFrameHeader,
  AssistantMessage,
  type AssistantFrameHeaderProps,
  type AssistantMessageProps,
  type AssistantOutcome,
} from './AssistantMessage.js'
export { ActionBar, AssistantMeta, type ActionBarProps, type AssistantMetaProps } from './MessageFooter.js'
export { ErrorBlock, type ErrorBlockProps } from './ErrorBlock.js'
export { formatStamp, formatTokens, settledStampOf } from './format.js'
export { messageTotalMs, settledMsOf } from './grouping.js'
export { MessageList, type MessageListProps } from './MessageList.js'
export { ReasoningBlock, type ReasoningBlockProps } from './ReasoningBlock.js'
export {
  groupTimeline,
  type AssistantTurnGroup,
  type Row,
  type TimelineGroup,
} from './turnGroups.js'
export { UserMessage, type UserMessageProps } from './UserMessage.js'
export { useElapsedSeconds, type ElapsedSeconds } from './useElapsedSeconds.js'
export { useReducedMotion } from './useReducedMotion.js'
