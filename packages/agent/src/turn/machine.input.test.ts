import { describe, expect, it } from 'vitest'

import type { TurnAttachment } from '@infinia/v2-protocol'

import { DEFAULT_MENTION_MAX_BYTES } from './input-expansion.js'
import type { AttachmentLoader, LoadedAttachment, LoadedMention } from './input-expansion.js'
import { createTestMachine } from './testing.js'

/**
 * S-01 R24/R25 (〔2026-12-03 补〕, E19/E20): attachments and `@` mentions are
 * expanded into content parts of the turn's first user message after
 * `turn.started` (which keeps the raw input verbatim); every per-item failure
 * degrades to a note line instead of failing the turn.
 */

const finishScript = {
  steps: [{ event: { type: 'finish' as const, reason: 'stop' as const } }],
}

/** Scripted loader: per-id attachment results, per-path mention results. */
class FakeLoader implements AttachmentLoader {
  readonly mentionRequests: { path: string; maxBytes: number }[] = []
  readonly attachmentRequests: { attachment: TurnAttachment; maxBytes: number }[] = []

  constructor(
    private readonly attachments: Map<string, LoadedAttachment | Error>,
    private readonly mentions: Map<string, LoadedMention | Error> = new Map(),
  ) {}

  async loadAttachment(attachment: TurnAttachment, maxBytes: number): Promise<LoadedAttachment> {
    this.attachmentRequests.push({ attachment, maxBytes })
    const id = typeof attachment === 'string' ? attachment : attachment.id
    const result = this.attachments.get(id)
    if (result instanceof Error) throw result
    if (result === undefined) throw new Error('upload not found')
    return result
  }

  async readMention(path: string, maxBytes: number): Promise<LoadedMention> {
    this.mentionRequests.push({ path, maxBytes })
    const result = this.mentions.get(path)
    if (result instanceof Error) throw result
    if (result === undefined) throw new Error('read failed')
    return result
  }
}

function firstUserContent(rig: Awaited<ReturnType<typeof createTestMachine>>): unknown[] {
  const request = rig.chat.requests[0]
  return request?.messages[0]?.role === 'user' ? request.messages[0].content : []
}

describe('TurnMachine input expansion (S-01 R24/R25, E19/E20)', () => {
  it('E19: a textual attachment becomes a named text block; the raw input stays on turn.started', async () => {
    const loader = new FakeLoader(new Map([
      ['at_1', { name: 'spec.md', mediaType: 'text/markdown', text: '# Spec', data: null, truncated: false, error: null }],
    ]))
    const rig = createTestMachine({ scripts: [finishScript], attachmentLoader: loader })
    const input = {
      text: '总结这份文档',
      attachments: [{ id: 'at_1', name: 'spec.md', mediaType: 'text/markdown' }],
    }
    const outcome = await rig.machine.start(input)
    expect(outcome.status).toBe('completed')
    // R2: turn.started keeps the input verbatim (R42 补〔2026-12-30 · 安全审查〕:
    // the machine normalizes the absent origin to `user` when publishing).
    expect(rig.frames[0]?.type).toBe('turn.started')
    expect(rig.frames[0]?.payload).toEqual({ turnId: 't_1', input: { ...input, origin: 'user' } })
    expect(firstUserContent(rig)).toEqual([
      { type: 'text', text: '总结这份文档' },
      { type: 'text', text: '[attachment: spec.md]\n# Spec' },
    ])
  })

  it('E19: an image attachment becomes a labeled text line plus an image content part', async () => {
    const loader = new FakeLoader(new Map([
      ['at_2', { name: 'shot.png', mediaType: 'image/png', text: null, data: 'aGVsbG8=', truncated: false, error: null }],
    ]))
    const rig = createTestMachine({ scripts: [finishScript], attachmentLoader: loader })
    const outcome = await rig.machine.start({
      text: '看截图',
      attachments: [{ id: 'at_2', name: 'shot.png', mediaType: 'image/png' }],
    })
    expect(outcome.status).toBe('completed')
    expect(firstUserContent(rig)).toEqual([
      { type: 'text', text: '看截图' },
      { type: 'text', text: '[attachment: shot.png]' },
      { type: 'image', mediaType: 'image/png', data: 'aGVsbG8=' },
    ])
  })

  it('R24: a failed or unsupported attachment degrades to one note line and the turn still completes', async () => {
    const loader = new FakeLoader(new Map<string, LoadedAttachment | Error>([
      ['at_9', new Error('upload not found')],
      ['at_10', { name: 'clip.mp4', mediaType: 'video/mp4', text: null, data: null, truncated: false, error: null }],
    ]))
    const rig = createTestMachine({ scripts: [finishScript], attachmentLoader: loader })
    const outcome = await rig.machine.start({
      text: '都看看',
      attachments: [
        { id: 'at_9', name: 'gone.bin', mediaType: 'application/octet-stream' },
        { id: 'at_10', name: 'clip.mp4', mediaType: 'video/mp4' },
      ],
    })
    expect(outcome.status).toBe('completed')
    expect(rig.frames.some((frame) => frame.type === 'turn.failed')).toBe(false)
    expect(firstUserContent(rig)).toEqual([
      { type: 'text', text: '都看看' },
      { type: 'text', text: '[attachment: gone.bin unavailable: upload not found]' },
      { type: 'text', text: '[attachment: clip.mp4 unavailable: unsupported media type video/mp4]' },
    ])
  })

  it('E20: @path mentions are read and injected; @file: is an alias and @/skill is ignored', async () => {
    const loader = new FakeLoader(new Map(), new Map([
      ['README.md', { path: 'README.md', text: 'hello', truncated: false, error: null }],
      ['docs/a.md', { path: 'docs/a.md', text: 'A', truncated: false, error: null }],
    ]))
    const rig = createTestMachine({ scripts: [finishScript], attachmentLoader: loader })
    const outcome = await rig.machine.start({
      text: '读一下',
      mentions: ['@README.md', '@file:docs/a.md', '@/deploy'],
    })
    expect(outcome.status).toBe('completed')
    expect(firstUserContent(rig)).toEqual([
      { type: 'text', text: '读一下' },
      { type: 'text', text: '[mentioned file: README.md]\nhello' },
      { type: 'text', text: '[mentioned file: docs/a.md]\nA' },
    ])
    expect(loader.mentionRequests.map((request) => request.path)).toEqual(['README.md', 'docs/a.md'])
  })

  it('R25: mentions over the per-file cap are truncated and marked, with the cap passed to the loader', async () => {
    const loader = new FakeLoader(new Map(), new Map([
      ['big.log', { path: 'big.log', text: 'tail', truncated: true, error: null }],
    ]))
    const rig = createTestMachine({ scripts: [finishScript], attachmentLoader: loader, mentionMaxBytes: 2048 })
    const outcome = await rig.machine.start({ text: '看日志', mentions: ['@big.log'] })
    expect(outcome.status).toBe('completed')
    expect(loader.mentionRequests[0]).toEqual({ path: 'big.log', maxBytes: 2048 })
    expect(firstUserContent(rig)).toEqual([
      { type: 'text', text: '看日志' },
      { type: 'text', text: '[mentioned file: big.log]\ntail\n[truncated: big.log limited to 2048 bytes]' },
    ])
  })

  it('R24/R25: without a loader the user message stays the plain text bubble; the default cap is 16384', async () => {
    const rig = createTestMachine({ scripts: [finishScript] })
    const outcome = await rig.machine.start({ text: '只有文本' })
    expect(outcome.status).toBe('completed')
    expect(firstUserContent(rig)).toEqual([{ type: 'text', text: '只有文本' }])
    expect(DEFAULT_MENTION_MAX_BYTES).toBe(16_384)
  })
})
