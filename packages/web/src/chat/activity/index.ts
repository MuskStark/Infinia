// Public surface of the tool call cards (card F2.6, anatomy revised by card
// U9 / specs/web R97) and tool detail views (card F2.7). Pure props-driven
// components: the shell owns grouping and detail loading; nothing here reads
// events itself.
export { ActivityCard, type ActivityCardProps } from './ActivityCard.js'
export { ToolDetail, type ToolDetailProps } from './ToolDetail.js'
export {
  callTarget,
  diffCounts,
  stepState,
  verbOf,
  type DiffCounts,
  type StepState,
  type VerbKey,
} from './steps.js'
export {
  type ActivityCall,
  type CommandOutputDetail,
  type DiffLine,
  type FileDiffDetail,
  type NoDetailDetail,
  type SearchMatch,
  type SearchMatchesDetail,
  type ToolDetailData,
  type WebContentDetail,
  type WebLink,
} from './types.js'
