/*
 * The `@` / `/` suggestion popup (card F2.11): one generic listbox rendered
 * above the composer card while a trigger token is in the draft. The `@`
 * instance lists workspace files (first 200, filtered by the text after the
 * `@`); the `/` instance lists the enabled skills. Highlight follows
 * ArrowUp/ArrowDown, Enter confirms, Esc closes — the keys arrive at the
 * textarea and the shell forwards them via `Composer`'s panel-key seam, so
 * this component is display-only plus click-to-confirm.
 *
 * Card V-B moves the surface onto Cherry's translucent blur card
 * (QuickPanelView.tsx:1136-1140) and mounts it with the enter motion
 * (translate-y/opacity over the 140ms in-ease), gated by the app's
 * reduced-motion hook and the motion-reduce class variants.
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useReducedMotion } from '../messages/useReducedMotion.js'

export interface TriggerItem {
  /** Stable identity (workspace path or skill id). */
  id: string
  /** Primary label (file name / skill name). */
  label: string
  /** Secondary line (directory / skill description). */
  hint?: string | undefined
}

export interface TriggerPanelProps {
  /** Which trigger opened the panel; picks the i18n strings. */
  kind: 'mention' | 'skill'
  items: readonly TriggerItem[]
  activeIndex: number
  onPick(index: number): void
}

// Card V-B (audit 3.8; Cherry QuickPanelView.tsx:1136-1140): the panel is
// Cherry's translucent blur card — a 76% --bg ground over backdrop-blur-2xl,
// a 0.5px border in --border, no shadow. The motion-reduce variants stay in
// the base class so reduced motion is inert at the CSS level too.
const PANEL_CLASS =
  'absolute bottom-full left-1/2 z-20 mb-2 w-[min(420px,100%)] -translate-x-1/2 overflow-hidden ' +
  'rounded-[var(--r-md)] border-[0.5px] border-[color:var(--border)] ' +
  'bg-[color:color-mix(in_srgb,var(--bg)_76%,transparent)] backdrop-blur-2xl ' +
  'motion-reduce:translate-y-0 motion-reduce:transition-none'

// The enter state, applied at mount (the panel renders conditionally): a
// 140ms rise with Cherry's out-look ease. Under reduced motion the hook drops
// the whole motion pair — only the reduced variants above remain.
const PANEL_ENTER_CLASS =
  'translate-y-0 opacity-100 transition-[translate,opacity] duration-[140ms] ' +
  'ease-[cubic-bezier(0.16,1,0.3,1)]'

const ROW_CLASS =
  'flex w-full cursor-pointer items-baseline gap-2 border-0 bg-transparent px-3 py-1.5 text-left ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)]'

export function TriggerPanel({ kind, items, activeIndex, onPick }: TriggerPanelProps): ReactNode {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const label = kind === 'mention' ? t('app.chat.mention.files.aria') : t('app.chat.mention.skills.aria')

  // Keep the highlighted row in view; hosts without scrollIntoView skip it.
  useEffect(() => {
    const active = document.querySelector('[data-part="trigger-panel"] [data-active="true"]')
    if (active !== null && typeof (active as HTMLElement).scrollIntoView === 'function') {
      ;(active as HTMLElement).scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  const panelClass = PANEL_CLASS + (reducedMotion ? '' : ' ' + PANEL_ENTER_CLASS)

  if (items.length === 0) {
    return (
      <div data-part="trigger-panel" data-kind={kind} role="listbox" aria-label={label} className={panelClass}>
        <div className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {kind === 'mention' ? t('app.chat.mention.files.empty') : t('app.chat.mention.skills.empty')}
        </div>
      </div>
    )
  }

  return (
    <div data-part="trigger-panel" data-kind={kind} role="listbox" aria-label={label} className={panelClass}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          data-active={index === activeIndex ? 'true' : 'false'}
          data-index={index}
          className={ROW_CLASS + (index === activeIndex ? ' bg-[color:var(--bg-hover)]' : '')}
          onClick={() => {
            onPick(index)
          }}
        >
          <span className="truncate">{item.label}</span>
          {item.hint !== undefined ? (
            <span className="ml-auto min-w-0 truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {item.hint}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  )
}
