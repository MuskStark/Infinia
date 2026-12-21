import { describe, expect, it } from 'vitest'

import type { ChatPort, ChatRequest } from '@infinia/v2-protocol'

import { PromptSuggestService, SUGGEST_MAX_OUTPUT_TOKENS, SuggestError, SUGGEST_SYSTEM_PROMPT } from './service.js'

/**
 * Input suggestion (specs/http R47, specs/web R161, card W-A): the chain is
 * 快速模型 → 默认模型 only, the request carries the fixed system prompt and a
 * 256-token budget, and an empty or over-long answer is served as `{text:''}`.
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

describe('PromptSuggestService (specs/http R47, specs/web R161)', () => {
  it('uses the quick model first, then the default, skipping an unresolvable quick model', async () => {
    const seen: ChatRequest[] = []
    const quick = fakeModel('m-q', 'quick answer', seen)
    const fallback = fakeModel('m-default', 'default answer', seen)
    const roles: { quick: string | null } = { quick: 'm-q' }
    const service = new PromptSuggestService({
      resolve: async (modelId) => (modelId === 'm-q' ? quick : modelId === null ? fallback : null),
      quickModel: () => roles.quick,
    })
    expect(await service.suggest({ entries: [] }, new AbortController().signal)).toEqual({
      text: 'quick answer',
      modelId: 'm-q',
    })
    roles.quick = null
    expect((await service.suggest({ entries: [] }, new AbortController().signal)).modelId).toBe('m-default')
    expect(seen).toHaveLength(2)
  })

  it('sends the system prompt, the entries as alternating messages and maxOutputTokens 256', async () => {
    const seen: ChatRequest[] = []
    const quick = fakeModel('m-q', 'a suggestion', seen)
    const service = new PromptSuggestService({
      resolve: async (modelId) => (modelId === 'm-q' ? quick : null),
      quickModel: () => 'm-q',
    })
    await service.suggest(
      {
        entries: [
          { role: 'user', text: 'first question' },
          { role: 'assistant', text: 'first answer' },
          { role: 'user', text: 'second question' },
        ],
      },
      new AbortController().signal,
    )
    expect(seen).toHaveLength(1)
    expect(seen[0]!.maxOutputTokens).toBe(SUGGEST_MAX_OUTPUT_TOKENS)
    expect(seen[0]!.messages).toHaveLength(4)
    expect(seen[0]!.messages[0]!.role).toBe('system')
    expect(textOf(seen[0]!.messages[0]!.content[0]!)).toBe(SUGGEST_SYSTEM_PROMPT)
    expect(seen[0]!.messages[1]!.role).toBe('user')
    expect(textOf(seen[0]!.messages[1]!.content[0]!)).toBe('first question')
    expect(seen[0]!.messages[2]!.role).toBe('assistant')
    expect(seen[0]!.messages[3]!.role).toBe('user')
  })

  it('trims the answer', async () => {
    const seen: ChatRequest[] = []
    const quick = fakeModel('m-q', '  a neat idea  ', seen)
    const service = new PromptSuggestService({
      resolve: async () => quick,
      quickModel: () => 'm-q',
    })
    expect(await service.suggest({ entries: [] }, new AbortController().signal)).toEqual({
      text: 'a neat idea',
      modelId: 'm-q',
    })
  })

  it('serves an over-120-code-point answer as no suggestion', async () => {
    const seen: ChatRequest[] = []
    const answer = `  ${'a suggestion that goes on and on and never stops within the budget '.repeat(4)} `
    expect([...answer.trim()].length).toBeGreaterThan(120)
    const quick = fakeModel('m-q', answer, seen)
    const service = new PromptSuggestService({
      resolve: async () => quick,
      quickModel: () => 'm-q',
    })
    expect(await service.suggest({ entries: [] }, new AbortController().signal)).toEqual({
      text: '',
      modelId: 'm-q',
    })
  })

  it('serves a whitespace-only answer as no suggestion', async () => {
    const quick = fakeModel('m-q', '   \n  ', [])
    const service = new PromptSuggestService({
      resolve: async () => quick,
      quickModel: () => 'm-q',
    })
    expect(await service.suggest({ entries: [] }, new AbortController().signal)).toEqual({
      text: '',
      modelId: 'm-q',
    })
  })

  it('accepts a 10-code-point answer and counts code points, not UTF-16 units', async () => {
    // 120 astral-plane code points are 240 UTF-16 units — still a suggestion.
    const emoji = '🙂'.repeat(120)
    const quick = fakeModel('m-q', emoji, [])
    const service = new PromptSuggestService({
      resolve: async () => quick,
      quickModel: () => 'm-q',
    })
    expect(await service.suggest({ entries: [] }, new AbortController().signal)).toEqual({
      text: emoji,
      modelId: 'm-q',
    })
  })

  it('refuses when no model can be resolved (coded UNPROCESSABLE_NO_MODEL)', async () => {
    const service = new PromptSuggestService({
      resolve: async () => null,
      quickModel: () => null,
    })
    await expect(service.suggest({ entries: [] }, new AbortController().signal)).rejects.toMatchObject({
      name: 'SuggestError',
      code: 'UNPROCESSABLE_NO_MODEL',
    })
    await expect(service.suggest({ entries: [] }, new AbortController().signal)).rejects.toBeInstanceOf(
      SuggestError,
    )
  })
})
