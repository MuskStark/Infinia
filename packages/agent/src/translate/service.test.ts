import { describe, expect, it } from 'vitest'

import type { ChatPort, ChatRequest } from '@infinia/v2-protocol'

import { TranslateError, TranslateService } from './service.js'

/**
 * Translation (〔2026-12-13 补〕specs/settings R43, E43): one plain-text
 * request through the role chain 翻译模型 → 快速模型 → 默认模型.
 */

interface FakeModel {
  port: ChatPort
  modelId: string
}

function fakeModel(modelId: string, answer: string, seen: ChatRequest[]): FakeModel {
  return {
    modelId,
    port: {
      // A plain async generator standing in for the port's stream.
      stream: async function* (request: ChatRequest): AsyncGenerator<{ type: 'text.delta'; delta: string }> {
        seen.push(request)
        for (const chunk of answer.split('|')) yield { type: 'text.delta', delta: chunk }
      },
    } as ChatPort,
  }
}

/** The text of a message part that must be a text part. */
function textOf(part: ChatRequest['messages'][number]['content'][number]): string {
  expect(part.type).toBe('text')
  return part.type === 'text' ? part.text : ''
}

describe('TranslateService (specs/settings E43)', () => {
  it('uses the translate model, sends the fixed prompt and joins the text deltas', async () => {
    const seen: ChatRequest[] = []
    const translate = fakeModel('m-translate', '你好 |世界', seen)
    const quick = fakeModel('m-quick', 'should not answer', seen)
    const service = new TranslateService({
      resolve: async (modelId) => (modelId === 'm-translate' ? translate : modelId === 'm-quick' ? quick : null),
      translateModel: () => 'm-translate',
      quickModel: () => 'm-quick',
    })

    expect(await service.translate({ text: 'Hello | world', target: '中文' }, new AbortController().signal)).toEqual({
      text: '你好 世界',
      modelId: 'm-translate',
    })
    expect(seen).toHaveLength(1)
    const system = textOf(seen[0]!.messages[0]!.content[0]!)
    const sent = textOf(seen[0]!.messages[1]!.content[0]!)
    expect(system).toContain('Translate everything the user sends into 中文.')
    expect(system).not.toContain('{target}')
    expect(sent).toBe('Hello | world')
  })

  it('falls through to the quick model, then the default, skipping an unresolvable model', async () => {
    const seen: ChatRequest[] = []
    const quick = fakeModel('m-quick', 'quick answer', seen)
    const fallback = fakeModel('m-default', 'default answer', seen)
    const roles: { translate: string | null; quick: string | null } = {
      translate: null,
      quick: 'm-quick',
    }
    const service = new TranslateService({
      resolve: async (modelId) => (modelId === 'm-translate' ? null : modelId === 'm-quick' ? quick : fallback),
      translateModel: () => roles.translate,
      quickModel: () => roles.quick,
    })
    // No translate model: the quick one answers.
    expect((await service.translate({ text: 'hi', target: 'English' }, new AbortController().signal)).modelId).toBe(
      'm-quick',
    )
    // A translate model that cannot be resolved is skipped for the quick one.
    roles.translate = 'm-translate'
    expect((await service.translate({ text: 'hi', target: 'English' }, new AbortController().signal)).modelId).toBe(
      'm-quick',
    )
    // No role model at all: the default.
    roles.translate = null
    roles.quick = null
    expect((await service.translate({ text: 'hi', target: 'English' }, new AbortController().signal)).modelId).toBe(
      'm-default',
    )
  })

  it('refuses when no model can be resolved', async () => {
    const service = new TranslateService({
      resolve: async () => null,
      translateModel: () => null,
      quickModel: () => null,
    })
    await expect(
      service.translate({ text: 'hi', target: 'English' }, new AbortController().signal),
    ).rejects.toMatchObject({
      name: 'TranslateError',
      code: 'UNPROCESSABLE_NO_MODEL',
    })
  })
})
