/*
 * The model drawer's price fields and draft parser (specs/web R169 ④): the
 * field anatomy keeps label / control / helper / inline error with the unit
 「<symbol> / 100 万 token」 beside the label and in the helper line, and the
 * parser implements the exact acceptance rules — negatives and non-numbers
 * are invalid, exactly one leg filled is the pair error, both empty clears,
 * both valid saves.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../../i18n/index.js'
import { ModelPricingField, parsePricingDraft } from './fields.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('parsePricingDraft (specs/web R169 ④, E292)', () => {
  it('both empty = clear the saved pricing', () => {
    expect(parsePricingDraft('', '')).toEqual({ kind: 'empty' })
    expect(parsePricingDraft('  ', '')).toEqual({ kind: 'empty' })
  })

  it('both valid = save the pair', () => {
    expect(parsePricingDraft('0.5', '3')).toEqual({ kind: 'valid', pricing: { input: 0.5, output: 3 } })
    expect(parsePricingDraft('0', '0')).toEqual({ kind: 'valid', pricing: { input: 0, output: 0 } })
  })

  it('negatives and non-numbers are invalid per leg', () => {
    expect(parsePricingDraft('-1', '2')).toEqual({ kind: 'error', input: 'invalid' })
    expect(parsePricingDraft('1', 'abc')).toEqual({ kind: 'error', output: 'invalid' })
  })

  it('exactly one leg filled is the pair error on the empty leg (nothing valid)', () => {
    expect(parsePricingDraft('0.5', '')).toEqual({ kind: 'error', output: 'incomplete' })
    expect(parsePricingDraft('', '3')).toEqual({ kind: 'error', input: 'incomplete' })
  })

  it('an invalid draft wins its leg; both legs can err at once', () => {
    expect(parsePricingDraft('-1', '')).toEqual({ kind: 'error', input: 'invalid', output: 'incomplete' })
  })
})

describe('ModelPricingField (specs/web R169 ④)', () => {
  it('renders the label with the unit beside it and in the helper line', () => {
    render(<ModelPricingField leg="input" value="" unit="$ / 100 万 token" onChange={() => {}} />)
    const field = document.querySelector('[data-part="model-field-pricing-input"]') as HTMLElement
    expect(field.textContent).toContain('输入价格')
    expect(field.textContent).toContain('$ / 100 万 token')
    expect((document.querySelector('[data-part="model-field-pricing-input-unit"]') as HTMLElement).textContent).toBe(
      '$ / 100 万 token',
    )
    expect((screen.getByLabelText('输入价格') as HTMLInputElement).value).toBe('')
    expect(document.querySelector('[data-part="model-pricing-input-error"]')).toBeNull()
  })

  it('shows the inline error under the leg and marks the control aria-invalid', () => {
    render(<ModelPricingField leg="output" value="-1" unit="¥ / 100 万 token" error="invalid" onChange={() => {}} />)
    expect((document.querySelector('[data-part="model-pricing-output-error"]') as HTMLElement).textContent).toBe(
      '价格必须是不小于 0 的数字。',
    )
    expect(screen.getByLabelText('输出价格').getAttribute('aria-invalid')).toBe('true')

    cleanup()
    render(<ModelPricingField leg="output" value="" unit="¥ / 100 万 token" error="incomplete" onChange={() => {}} />)
    expect((document.querySelector('[data-part="model-pricing-output-error"]') as HTMLElement).textContent).toBe(
      '输入与输出价格必须同时填写。',
    )
  })

  it('typing hands the draft to onChange', () => {
    const onChange = vi.fn()
    render(<ModelPricingField leg="input" value="" unit="$ / 100 万 token" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('输入价格'), { target: { value: '2.5' } })
    expect(onChange).toHaveBeenCalledWith('2.5')
  })
})
