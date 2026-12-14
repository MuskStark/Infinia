// Public surface of the composer area (cards F2.10 + F2.11 + F2.13 + F2.16).
// `Composer`/`ContextUsageControl`/`QueueStrip`/`AttachmentChips`/`TriggerPanel`
// are pure props-driven components; `ChatComposer` is the container that owns
// the draft, uploads and queue calls. The shell maps the SessionView; nothing
// here reads events directly.
export { Composer, type ComposerDisabledReason, type ComposerProps } from './Composer.js'
export {
  ContextCompactionNotice,
  ContextUsageControl,
  compactTokenCount,
  contextUsageColor,
  normalizeContextPercentage,
  type ContextCompactionNoticeProps,
  type ContextUsageControlProps,
} from './ContextUsage.js'
export { ChatComposer, type ChatComposerProps } from './ChatComposer.js'
export { QueueStrip, type QueueStripProps } from './QueueStrip.js'
export {
  ComposerChips,
  SentChips,
  type ComposerChip,
  type ComposerChipsProps,
  type ReferenceChip,
  type SentChipsProps,
  type UploadChip,
  type UploadState,
} from './AttachmentChips.js'
export { TriggerPanel, type TriggerItem, type TriggerPanelProps } from './TriggerPanel.js'
export { detectTrigger, type TriggerKind, type TriggerToken } from './detectTrigger.js'
export { MENTION_FILE_LIMIT, useEnabledSkills, useWorkspaceFiles, walkWorkspaceFiles } from './usePanelData.js'
export { createXhrUploader, type AttachmentUploader, type UploadOptions, type XhrUploaderOptions } from './xhrUpload.js'
