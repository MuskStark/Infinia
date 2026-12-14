import type { ChatMessage, ChatPart, ReasoningPart } from '@infinia/v2-protocol'

/**
 * Deterministic textual rendering of normalized chat messages (internal).
 * Used wherever a whole working-set message must become plain text: the R5
 * estimate, the R6 summary request listing and the R14 usage fallback.
 */

function textOfPart(part: ChatPart | ReasoningPart): string {
  switch (part.type) {
    case 'text':
      return part.text
    case 'image':
      return `[image ${part.mediaType}]`
    case 'tool_call':
      return `[tool call ${part.name} ${JSON.stringify(part.arguments)}]`
    case 'tool_result': {
      const rendered = part.content.map((inner) =>
        inner.type === 'text' ? inner.text : `[image ${inner.mediaType}]`,
      )
      const label = part.isError ? 'tool error' : 'tool result'
      return `[${label} for ${part.callId}] ${rendered.join('\n')}`
    }
    case 'reasoning':
      // S-06 R15: replayed reasoning stays out of the plain-text projection —
      // estimates and summaries saw none of it before replay existed either.
      return ''
  }
}

export function messageToText(message: ChatMessage): string {
  return message.content.map(textOfPart).join('\n')
}

export function messagesToText(messages: readonly ChatMessage[]): string {
  return messages.map(messageToText).join('\n')
}
