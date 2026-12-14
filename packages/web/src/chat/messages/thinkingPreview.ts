// Reasoning preview extraction, following Cherry Studio's
// `components/chat/messages/blocks/thinkingPreview.ts` (design ported;
// AGPL-3.0 upstream, our repo AGPL-3.0): the collapsed reasoning row shows
// one completed sentence or line, not the whole text. A sentence ends at
// CJK `。！？`, at ASCII `.!?` followed by whitespace, or at a line break;
// whitespace runs collapse to single spaces. The scan is incremental — it
// keeps a small state so a growing reasoning part rescans only its tail,
// and restarts when the prefix was rewritten.
const CJK_SENTENCE_ENDINGS = '。！？'
const ASCII_SENTENCE_ENDINGS = '.!?'
const NORMALIZED_WHITESPACE_PATTERN = /\s+/g
const WHITESPACE_CHARACTER_PATTERN = /\s/
/** Tail kept in the scan state, so a rewritten prefix is detected without comparing the full text. */
const CONTINUATION_MARKER_LENGTH = 32

export interface ThinkingPreviewScanState {
  contentLength: number
  continuationMarker: string
  latestCompletedSegment: string
  nextIndex: number
  segmentStart: number
}

export interface ThinkingPreviewScanResult {
  preview: string
  state: ThinkingPreviewScanState
}

/** Collapse whitespace runs to single spaces and trim the ends. */
export function normalizeThinkingPreview(content: string): string {
  return content.replace(NORMALIZED_WHITESPACE_PATTERN, ' ').trim()
}

/**
 * The segment boundary at `index`, if the character there completes one:
 * a line break, a CJK sentence ending (the next character may be another
 * CJK ending — consecutive `！！` stay in one segment), or an ASCII
 * sentence ending that must be followed by whitespace.
 */
function boundaryAt(content: string, index: number): 'line' | 'sentence' | null {
  const character = content.charAt(index)
  const nextCharacter = content.charAt(index + 1)
  if (character === '\n' || character === '\r') return 'line'
  const followingCjkEnding = CJK_SENTENCE_ENDINGS.includes(nextCharacter)
  if (CJK_SENTENCE_ENDINGS.includes(character) && !followingCjkEnding) return 'sentence'
  if (ASCII_SENTENCE_ENDINGS.includes(character) && WHITESPACE_CHARACTER_PATTERN.test(nextCharacter)) {
    return 'sentence'
  }
  return null
}

/**
 * Advance the scan over `content` from `previousState` (or from scratch).
 * The preview is the latest completed sentence/line; a trailing CJK ending
 * shows immediately but keeps the cursor on the punctuation in case the
 * next chunk appends another ending that belongs to the same segment.
 */
export function scanThinkingPreview(
  content: string,
  previousState?: ThinkingPreviewScanState,
): ThinkingPreviewScanResult {
  // Streaming reasoning parts grow by append; a fixed-size tail marker
  // detects an unexpected rewrite without comparing the whole prefix.
  const continuationMarkerStart = previousState
    ? Math.max(0, previousState.contentLength - previousState.continuationMarker.length)
    : 0
  const canContinue =
    previousState !== undefined &&
    content.length > previousState.contentLength &&
    content.slice(continuationMarkerStart, previousState.contentLength) === previousState.continuationMarker
  let latestCompletedSegment = canContinue ? previousState.latestCompletedSegment : ''
  let index = canContinue ? previousState.nextIndex : 0
  let segmentStart = canContinue ? previousState.segmentStart : 0

  while (index < content.length - 1) {
    const character = content.charAt(index)
    const nextCharacter = content.charAt(index + 1)
    const boundary = boundaryAt(content, index)
    if (boundary === null) {
      index += 1
      continue
    }
    const segmentEnd = boundary === 'line' ? index : index + 1
    const completedSegment = normalizeThinkingPreview(content.slice(segmentStart, segmentEnd))
    if (completedSegment !== '') latestCompletedSegment = completedSegment
    index += character === '\r' && nextCharacter === '\n' ? 2 : 1
    segmentStart = index
  }

  const trailingCharacter = content.charAt(index)
  let preview = latestCompletedSegment
  if (trailingCharacter === '\n' || trailingCharacter === '\r') {
    const completedSegment = normalizeThinkingPreview(content.slice(segmentStart, index))
    if (completedSegment !== '') latestCompletedSegment = completedSegment
    index += 1
    segmentStart = index
    preview = latestCompletedSegment
  } else if (CJK_SENTENCE_ENDINGS.includes(trailingCharacter)) {
    const completedSegment = normalizeThinkingPreview(content.slice(segmentStart, index + 1))
    if (completedSegment !== '') preview = completedSegment
  }

  return {
    preview,
    state: {
      contentLength: content.length,
      continuationMarker: content.slice(-CONTINUATION_MARKER_LENGTH),
      latestCompletedSegment,
      nextIndex: index,
      segmentStart,
    },
  }
}

/**
 * The settled collapsed preview: the FIRST completed sentence/line of the
 * reasoning (not the latest, and never the whole transcript); falls back to
 * the whole normalized text when nothing completed.
 */
export function settledThinkingPreview(content: string): string {
  let index = 0
  let segmentStart = 0
  while (index < content.length - 1) {
    const boundary = boundaryAt(content, index)
    if (boundary === null) {
      index += 1
      continue
    }
    const segmentEnd = boundary === 'line' ? index : index + 1
    const completedSegment = normalizeThinkingPreview(content.slice(segmentStart, segmentEnd))
    if (completedSegment !== '') return completedSegment
    index += content.charAt(index) === '\r' && content.charAt(index + 1) === '\n' ? 2 : 1
    segmentStart = index
  }
  const trailingCharacter = content.charAt(content.length - 1)
  if (trailingCharacter === '\n' || trailingCharacter === '\r') {
    const completedSegment = normalizeThinkingPreview(content.slice(segmentStart, content.length - 1))
    if (completedSegment !== '') return completedSegment
  }
  return normalizeThinkingPreview(content)
}
