// Catalog price lookup for the model drawer's prefill (specs/web R169 ④,
// S-06 R29): the bundled `@cherrystudio/provider-registry` model catalog
// (MIT, third_party/port-manifest.json) carries `pricing` for about half its
// entries. A catalog price is a UI SUGGESTION only — R29 keeps it out of the
// effective facts until the user saves it as an override. Pure module: the
// bundled snapshot is static data, the lookup is a pure function.
import { bundledModels } from '@cherrystudio/provider-registry/data/models'
import { round6, type Currency, type ModelPricing } from '@infinia/v2-protocol'

/** One bundled catalog entry's saved-able price legs, with their currencies. */
interface CatalogEntryPrice {
  input: number
  inputCurrency: Currency
  output: number
  outputCurrency: Currency
}

// Indexed once at module load: id → the entry's input/output legs. Entries
// without both legs priced (or with null values) are simply absent — there is
// nothing to suggest. Duplicate ids keep the last entry (the catalog is flat).
const CATALOG_PRICES = new Map<string, CatalogEntryPrice>()
for (const entry of bundledModels.models) {
  const pricing = entry.pricing
  if (pricing === undefined) continue
  const { input, output } = pricing
  if (input.perMillionTokens === null || output.perMillionTokens === null) continue
  if (input.currency === undefined || output.currency === undefined) continue
  // Catalog values carry float tails (0.39999999999999997) — round to the
  // protocol's 6 decimals (S-06 R29 round₆) so the prefill is a clean number.
  CATALOG_PRICES.set(entry.id, {
    input: round6(input.perMillionTokens),
    inputCurrency: input.currency,
    output: round6(output.perMillionTokens),
    outputCurrency: output.currency,
  })
}

/**
 * The bundled catalog's price for one model id in exactly the requested
 * currency: non-null only when the entry prices BOTH legs in that currency.
 * `null` = no suggestion (unknown id, unpriced entry, or the other currency —
 * the catalog ships USD-only today, so CNY lookups come back empty).
 */
export function catalogPrice(modelId: string, currency: Currency): ModelPricing | null {
  const entry = CATALOG_PRICES.get(modelId)
  if (entry === undefined) return null
  if (entry.inputCurrency !== currency || entry.outputCurrency !== currency) return null
  return { input: entry.input, output: entry.output }
}

/** The display symbol of a provider currency (the drawer's unit labels). */
export function currencySymbol(currency: Currency): string {
  return currency === 'CNY' ? '¥' : '$'
}
