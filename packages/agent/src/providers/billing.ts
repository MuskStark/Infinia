import type { BillingMode, Currency } from '@infinia/v2-protocol'

import { ProviderError } from './errors.js'

/*
 * Provider billing facts (S-06 R29〔2026-12-26 补〕; HTTP S-15 R52): the
 * `billingMode`/`currency` scalars ride the ordinary record merge — this
 * module owns the two derived rules the merge cannot express: the effective
 * mode a view renders (absent storage reads as `free`, E69) and the R52
 * currency constraint (`api` without a currency is refused before anything
 * is stored, so a refusal leaves the store untouched). Extracted from
 * `service.ts` to keep it under the 500-line ceiling.
 */

/** Anything carrying the two billing scalars (a body, a record or a view). */
export interface BillingFacts {
  billingMode?: BillingMode | undefined
  currency?: Currency | undefined
}

/** The R29/R52 view rule: the effective billing mode; absent storage = `free`. */
export function billingModeOf(record: BillingFacts): BillingMode {
  return record.billingMode ?? 'free'
}

/**
 * R52/E69: an effective mode of `api` requires a `currency` — the request
 * value when the body carried one, else the stored one. Other modes never
 * require it. The caller raises before any store write.
 */
export function assertApiCurrency(record: BillingFacts): void {
  if (record.billingMode === 'api' && record.currency === undefined) {
    throw new ProviderError('INVALID_BODY', 'provider in api billing mode requires a currency', 'currency')
  }
}
