/*
 * Token meta readout as a hover-card trigger + details card (card V-C,
 * specs/web R156 · E279, audit 1.3; Cherry Studio's frame/MessageTokens.tsx
 * + MessageTokenDetailsCard.tsx — AGPL-3.0 read-only reference, measurements
 * only, not copied): the settled `N Tokens · M Token/秒` line is a real
 * button that opens a 448px hover card on hover AND keyboard focus
 * (openDelay 200 / closeDelay 100, side top / align end / sideOffset 8 /
 * collisionPadding 12 — Cherry's trigger + content props). The card lists
 * EXACTLY the fields the turn's usage carries — 输入/输出, 缓存 only when
 * the usage carries `cachedInputTokens`, 总计 = input+output (cached is its
 * own line, never folded into the total), 模型, 时长, 速度 — and a field the
 * turn lacks is omitted (no dashes, no zeros of honour). R169 ⑦ adds the
 * money layer: a settled turn whose model prices (API-billing provider,
 * saved pricing, currency set) appends the formatted total to the trigger
 * line and a 「花费」 row (total + muted 输入/输出 split) to the card,
 * computed through the protocol's `costOf` — any missing fact means NEITHER
 * appears, never a ¥0. Cherry's trigger
 * click calls its `locateMessage`; this product has no such action, so the
 * trigger only opens the card. Without a usage there is nothing to detail:
 * the readout renders as today's plain spans (the settled branch of a
 * usage-less caller), and the live/streaming states never mount a trigger.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@infinia/v2-ui'

import { formatCost, turnCostLegs, turnPricingOf, type TurnCostLegs } from './turnCost.js'
import { useModelPricing } from './useModelPricing.js'

/** The settled turn's usage as folded by the client view (`turnUsage`). */
export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  /** Vendor-reported cache-read breakdown of `inputTokens` (protocol UsageSchema). */
  cachedInputTokens?: number | undefined
  /** Vendor-reported reasoning breakdown of `outputTokens` (protocol UsageSchema). */
  reasoningTokens?: number | undefined
}

export interface TokenDetailsCardProps {
  /** The turn's usage; without it the readout renders without a trigger. */
  usage?: TokenUsage | undefined
  /** The formatted token count ("80 Tokens") shown inside the trigger. */
  tokensText: string
  /** The formatted speed ("20 Token/秒"); omitted when unknown. */
  speedText?: string | undefined
  /** The assistant frame's model label; omitted when unknown. */
  model?: string | undefined
  /** The settled turn duration in ms; omitted when unknown. */
  durationMs?: number | undefined
}

/** Cherry's trigger classes: pointer, muted until hover/focus deepens it. */
const TRIGGER_CLASS =
  'cursor-pointer select-text border-0 bg-transparent p-0 text-right text-[length:var(--fs-12)] ' +
  'leading-5 tabular-nums text-[color:var(--text-3)] transition-colors duration-150 ' +
  'hover:text-[color:var(--text)] focus-visible:text-[color:var(--text)] focus-visible:underline ' +
  'focus-visible:outline-none'

/** The readout spans; inside the trigger button when the usage is known. */
function Readout({
  tokensText,
  speedText,
  costText,
}: {
  tokensText: string
  speedText?: string | undefined
  costText?: string | undefined
}): ReactNode {
  return (
    <>
      <span data-part="assistant-meta-tokens-value">{tokensText}</span>
      {speedText !== undefined ? (
        <>
          <span aria-hidden="true" className="px-1">
            ·
          </span>
          <span data-part="assistant-meta-speed">{speedText}</span>
        </>
      ) : null}
      {/* R169 ⑦: the settled cost rides after the speed — only when the
          turn actually has one (never a ¥0 placeholder). */}
      {costText !== undefined ? (
        <>
          <span aria-hidden="true" className="px-1">
            ·
          </span>
          <span data-part="assistant-meta-cost">{costText}</span>
        </>
      ) : null}
    </>
  )
}

function Row({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div data-part="token-details-row" className="flex items-baseline justify-between gap-4">
      <span className="text-[color:var(--text-3)]">{label}</span>
      <span className="tabular-nums text-[color:var(--text)]">{value}</span>
    </div>
  )
}

export function TokenDetailsCard({
  usage,
  tokensText,
  speedText,
  model,
  durationMs,
}: TokenDetailsCardProps): ReactNode {
  const { t, i18n } = useTranslation()
  const contentId = useId()
  // Radix's hover/focus open sequence is mirrored into state so the trigger
  // can carry Cherry's `aria-describedby` wiring while the card is open.
  const [open, setOpen] = useState(false)
  // R169 ⑦: the turn's cost prices its usage at the turn model's saved
  // price in the holding provider's currency — through the protocol's own
  // `costOf` (turnCost.ts). Without a usage, a model id or resolvable
  // price facts there is no cost and neither readout appears.
  const { models, providers } = useModelPricing()
  const pricing = turnPricingOf(model, models, providers)
  const legs: TurnCostLegs | null =
    usage !== undefined && pricing !== null ? turnCostLegs(usage, pricing.model, pricing.provider) : null
  const costText = legs === null ? undefined : formatCost(legs.total, i18n.language)
  if (usage === undefined) {
    // No usage: today's plain readout (no trigger, no card) — the value and
    // speed spans are siblings, exactly the pre-card DOM.
    return (
      <>
        <span data-part="assistant-meta-tokens">{tokensText}</span>
        {speedText !== undefined ? (
          <>
            <span aria-hidden="true" className="px-1">
              ·
            </span>
            <span data-part="assistant-meta-speed">{speedText}</span>
          </>
        ) : null}
      </>
    )
  }
  return (
    <HoverCard openDelay={200} closeDelay={100} open={open} onOpenChange={setOpen}>
      <HoverCardTrigger asChild>
        <button type="button" data-part="assistant-meta-tokens" aria-describedby={open ? contentId : undefined} className={TRIGGER_CLASS}>
          <Readout tokensText={tokensText} speedText={speedText} costText={costText} />
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        id={contentId}
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
        data-part="token-details-card"
        // Cherry's w-[28rem] p-0 content; the surface tokens override the
        // primitive's popover defaults the same way ContextUsage does.
        className="w-[28rem] border-[color:var(--border)] bg-[color:var(--bg)] p-0 text-[color:var(--text)] shadow-[var(--shadow-md)]"
      >
        <div className="flex flex-col gap-1.5 p-3 text-[length:var(--fs-12)] leading-5">
          <Row label={t('app.chat.tokens.input')} value={String(usage.inputTokens)} />
          <Row label={t('app.chat.tokens.output')} value={String(usage.outputTokens)} />
          {usage.cachedInputTokens !== undefined ? (
            <Row label={t('app.chat.tokens.cached')} value={String(usage.cachedInputTokens)} />
          ) : null}
          {/* Cherry prints the breakdowns as their own lines; the total is input+output only. */}
          <Row label={t('app.chat.tokens.total')} value={String(usage.inputTokens + usage.outputTokens)} />
          {/* R169 ⑦: the 「花费」 row — the total, and beneath it in muted
              text the 输入/输出 legs at the same prices. Present only when
              the turn actually prices (see turnCost.ts). */}
          {legs !== null ? (
            <div data-part="token-details-row" className="flex items-baseline justify-between gap-4">
              <span className="text-[color:var(--text-3)]">{t('app.chat.cost.total')}</span>
              <div className="flex flex-col items-end gap-0.5">
                <span data-part="token-details-cost-total" className="tabular-nums text-[color:var(--text)]">
                  {costText}
                </span>
                <span data-part="token-details-cost-split" className="text-[color:var(--text-3)]">
                  {t('app.chat.cost.split', {
                    input: formatCost(legs.input, i18n.language),
                    output: formatCost(legs.output, i18n.language),
                  })}
                </span>
              </div>
            </div>
          ) : null}
          {model !== undefined && model !== '' ? <Row label={t('app.chat.tokens.model')} value={model} /> : null}
          {durationMs !== undefined ? (
            <Row
              label={t('app.chat.tokens.duration')}
              value={t('app.chat.tokens.durationValue', { value: Math.max(0, Math.round(durationMs / 1000)) })}
            />
          ) : null}
          {speedText !== undefined ? <Row label={t('app.chat.tokens.speed')} value={speedText} /> : null}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
