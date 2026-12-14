/// <reference types="node" />

import type { ChatEvent, ChatPort, ChatRequest } from '../chat.js'

/**
 * Scripted `ChatPort`: each `stream` call consumes the next script and yields
 * its events in order, stopping early when the signal aborts. Requests and
 * signals are recorded for assertions. Streaming without a queued script is a
 * programming error and throws.
 */
export class FakeChatPort implements ChatPort {
  readonly requests: ChatRequest[] = []
  readonly signals: AbortSignal[] = []

  private readonly scripts: ChatEvent[][] = []

  constructor(scripts?: ChatEvent[][]) {
    if (scripts !== undefined) this.scripts.push(...scripts)
  }

  /** Queue the events for the next `stream` call. */
  enqueue(script: ChatEvent[]): void {
    this.scripts.push(script)
  }

  /** Scripts queued but not yet consumed. */
  get pendingScriptCount(): number {
    return this.scripts.length
  }

  async *stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    this.requests.push(request)
    this.signals.push(signal)
    const script = this.scripts.shift()
    if (script === undefined) {
      throw new Error('FakeChatPort: no scripted events queued for this stream() call')
    }
    for (const event of script) {
      if (signal.aborted) return
      yield event
    }
  }
}
