// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: adapted to the collapsed ModelKind purpose mapping (the endpointTypes/modalities cases have no counterpart) plus new cases for the id normalisation charset, the form builder (empty/inherit fields absent, compat protocol order), validation and the complete-map assembly.
/*
 * The model drawer's pure layer (specs/web R67/R68, card C8): tests adapted
 * from Cherry Studio ModelDrawer/__tests__/modelPurpose.test.ts (AGPL-3.0),
 * collapsed to our five `ModelKind`s and the sparse `ModelOverride` — purpose
 * inference, purpose→override mapping, the ported id normalisation, the
 * form→override builder (empty/inherit fields stay absent) and validation.
 */
import { describe, expect, it } from 'vitest'
import type { Model, ModelOverride, Provider } from '@infinia/v2-protocol'

import {
  buildOverride,
  inferModelPurpose,
  initialForm,
  isValidModelId,
  normalizeModelId,
  purposeToOverride,
  validateForm,
  withModelOverride,
  type ModelFormState,
} from './purpose.js'

const modelOf = (overrides: Partial<Model> = {}): Model => ({
  id: 'm-b',
  providerId: 'p_1',
  label: 'M-B',
  contextWindow: 128000,
  maxOutput: 16384,
  kind: 'chat',
  enabled: true,
  ...overrides,
})

describe('inferModelPurpose (R67/R48: override ?? view kind ?? chat)', () => {
  it.each([
    ['chat', 'chat'],
    ['embedding', 'embedding'],
    ['image', 'image'],
    ['audio', 'audio'],
    ['rerank', 'rerank'],
  ] as const)('the view kind %s selects itself when no override pins one', (kind, expected) => {
    expect(inferModelPurpose(modelOf({ kind }))).toBe(expected)
  })

  it('the override kind wins over the view kind (the R48 chain first layer)', () => {
    const override: ModelOverride = { kind: 'embedding' }
    expect(inferModelPurpose(modelOf({ kind: 'chat' }), override)).toBe('embedding')
  })

  it('a model without a kind falls back to chat (absent = chat, R25)', () => {
    const model = modelOf()
    delete (model as { kind?: string }).kind
    expect(inferModelPurpose(model)).toBe('chat')
  })
})

describe('purposeToOverride (the chosen purpose maps onto kind + defaults)', () => {
  it.each(['chat', 'embedding', 'image', 'audio', 'rerank'] as const)(
    '%s maps to exactly {kind:%s} — no reasoning-capability defaults are invented',
    (purpose) => {
      expect(purposeToOverride(purpose)).toEqual({ kind: purpose })
    },
  )
})

describe('model id normalisation (ported from upstream helpers)', () => {
  it('trims surrounding whitespace and keeps the allowed charset', () => {
    expect(normalizeModelId('  openai/gpt-4o  ')).toBe('openai/gpt-4o')
    expect(normalizeModelId('deepseek-v3.1')).toBe('deepseek-v3.1')
    expect(normalizeModelId('anthropic/claude-3-5-sonnet:test')).toBe('anthropic/claude-3-5-sonnet:test')
    expect(isValidModelId('openai/gpt-4o')).toBe(true)
    expect(isValidModelId('a_b.c:d/e')).toBe(true)
  })

  it.each(['my model', ' line1\nline2', 'tab\tid', '中文', 'a+b', '模型#1'])(
    'rejects %j (whitespace or characters outside [A-Za-z0-9._:/-])',
    (raw) => {
      expect(isValidModelId(normalizeModelId(raw))).toBe(false)
    },
  )

  it('an empty id is invalid', () => {
    expect(isValidModelId(normalizeModelId('   '))).toBe(false)
  })
})

describe('initialForm (effective values prefill; inherit stays empty)', () => {
  it('an unoverridden model starts empty/inherit at its effective kind', () => {
    expect(initialForm(modelOf({ kind: 'embedding' }))).toEqual({
      id: 'm-b',
      displayName: '',
      kind: 'embedding',
      contextWindow: '',
      maxOutput: '',
      reasoning: 'inherit',
      effort: 'inherit',
      compat: [],
      enabled: true,
    })
  })

  it('the override values prefill their fields (enabled false reads back off)', () => {
    const override: ModelOverride = {
      displayName: 'DeepSeek Chat',
      contextWindow: 128000,
      maxOutput: 8192,
      reasoning: false,
      reasoningEffort: 'low',
      compat: ['drop_reasoning_effort'],
      enabled: false,
      kind: 'chat',
    }
    expect(initialForm(modelOf(), override)).toEqual({
      id: 'm-b',
      displayName: 'DeepSeek Chat',
      kind: 'chat',
      contextWindow: '128000',
      maxOutput: '8192',
      reasoning: 'false',
      effort: 'low',
      compat: ['drop_reasoning_effort'],
      enabled: false,
    })
  })
})

describe('buildOverride (empty/inherit fields stay absent; kind always rides)', () => {
  const base: ModelFormState = {
    id: 'm-b',
    displayName: '',
    kind: 'chat',
    contextWindow: '',
    maxOutput: '',
    reasoning: 'inherit',
    effort: 'inherit',
    compat: [],
    enabled: true,
  }

  it('an all-inherit form builds exactly {kind:"chat"} (E137)', () => {
    expect(buildOverride(base)).toEqual({ kind: 'chat' })
  })

  it('every set field lands in the entry; compat keeps protocol order (E136)', () => {
    expect(
      buildOverride({
        ...base,
        displayName: '  DeepSeek Chat  ',
        contextWindow: '128000',
        maxOutput: '8192',
        reasoning: 'true',
        effort: 'medium',
        compat: ['temperature_one', 'drop_reasoning_effort'],
        enabled: false,
      }),
    ).toEqual({
      kind: 'chat',
      displayName: 'DeepSeek Chat',
      contextWindow: 128000,
      maxOutput: 8192,
      reasoning: true,
      reasoningEffort: 'medium',
      compat: ['drop_reasoning_effort', 'temperature_one'],
      enabled: false,
    })
  })

  it('reasoning false is written explicitly (an explicit false beats a catalog true, R22)', () => {
    expect(buildOverride({ ...base, reasoning: 'false' })).toEqual({ kind: 'chat', reasoning: false })
  })
})

describe('validateForm (disabled save on invalid, R67/R70)', () => {
  const base: ModelFormState = {
    id: 'my-gw/model-x', // R70: any valid id is addable — the base is a free id
    displayName: '',
    kind: 'chat',
    contextWindow: '',
    maxOutput: '',
    reasoning: 'inherit',
    effort: 'inherit',
    compat: [],
    enabled: true,
  }
  const opts = {
    isAdd: true,
    syncedIds: new Set(['m-a', 'm-b', 'm-c']),
    overriddenIds: new Set(['m-a', 'm-b']),
  }

  it('a valid add form has no errors (free ids are addable since R70)', () => {
    expect(validateForm(base, opts)).toEqual({})
    expect(validateForm({ ...base, id: 'not-synced' }, opts)).toEqual({})
  })

  it('add mode demands an id', () => {
    expect(validateForm({ ...base, id: '   ' }, opts).id).toBe('required')
  })

  it.each(['my model', 'a#b'])('id %j outside the charset is invalid', (id) => {
    expect(validateForm({ ...base, id }, opts).id).toBe('invalid')
  })

  it('an id that already has an override is taken', () => {
    expect(validateForm({ ...base, id: 'm-a' }, opts).id).toBe('taken')
  })

  it('a synced id without an override is taken too (the server answers 409, R70)', () => {
    expect(validateForm({ ...base, id: 'm-c' }, opts).id).toBe('taken')
  })

  it('edit mode never re-validates the locked id', () => {
    expect(validateForm({ ...base, id: 'not-synced' }, { ...opts, isAdd: false }).id).toBeUndefined()
  })

  it('a display name over 80 characters is too long', () => {
    expect(validateForm({ ...base, displayName: 'x'.repeat(80) }, opts).displayName).toBeUndefined()
    expect(validateForm({ ...base, displayName: 'x'.repeat(81) }, opts).displayName).toBe('tooLong')
  })

  it.each(['0', '-1', 'abc', '1.5', '12 000'])('context window %j is not a positive integer', (value) => {
    expect(validateForm({ ...base, contextWindow: value }, opts).contextWindow).toBe('invalid')
  })

  it.each(['0', '-1', 'abc'])('max output %j is not a positive integer', (value) => {
    expect(validateForm({ ...base, maxOutput: value }, opts).maxOutput).toBe('invalid')
  })

  it('empty limit drafts inherit (no error)', () => {
    expect(validateForm({ ...base, contextWindow: '', maxOutput: '' }, opts)).toEqual({})
  })
})

describe('withModelOverride (the COMPLETE-map PATCH assembly, R67/R68)', () => {
  const provider: Pick<Provider, 'models'> = { models: { 'm-a': { contextWindow: 8192 } } }

  it('add: the new entry joins the map, untouched overrides verbatim (E142)', () => {
    expect(withModelOverride(provider, 'm-c', { kind: 'embedding', enabled: false })).toEqual({
      'm-a': { contextWindow: 8192 },
      'm-c': { kind: 'embedding', enabled: false },
    })
  })

  it('edit: replaces exactly the target entry, other entries intact (E136)', () => {
    const next = withModelOverride(provider, 'm-a', { kind: 'chat', displayName: 'A' })
    expect(next).toEqual({ 'm-a': { kind: 'chat', displayName: 'A' } })
    // The stored record is not mutated.
    expect(provider.models).toEqual({ 'm-a': { contextWindow: 8192 } })
  })

  it('add onto a provider without any overrides starts the map', () => {
    expect(withModelOverride({}, 'm-c', { enabled: true })).toEqual({ 'm-c': { enabled: true } })
  })
})
