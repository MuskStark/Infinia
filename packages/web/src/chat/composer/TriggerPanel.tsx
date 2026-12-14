/*
 * The `@` / `/` suggestion popup (card F2.11): one generic listbox rendered
 * above the composer card while a trigger token is in the draft. The `@`
 * instance lists workspace files (first 200, filtered by the text after the
 * `@`); the `/` instance lists the enabled skills. Highlight follows
 * ArrowUp/ArrowDown, Enter confirms, Esc closes — the keys arrive at the
 * textarea and the shell forwards them via `Composer`'s panel-key seam, so
 * this component is display-only plus click-to-confirm.
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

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

const PANEL_CLASS =
  'absolute bottom-full left-1/2 z-20 mb-2 w-[min(420px,100%)] -translate-x-1/2 overflow-hidden ' +
  'rounded-[var(--r-md)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'shadow-[var(--shadow-md)]'

const ROW_CLASS =
  'flex w-full cursor-pointer items-baseline gap-2 border-0 bg-transparent px-3 py-1.5 text-left ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)]'

export function TriggerPanel({ kind, items, activeIndex, onPick }: TriggerPanelProps): ReactNode {
  const { t } = useTranslation()
  const label = kind === 'mention' ? t('app.chat.mention.files.aria') : t('app.chat.mention.skills.aria')

  // Keep the highlighted row in view; hosts without scrollIntoView skip it.
  useEffect(() => {
    const active = document.querySelector('[data-part="trigger-panel"] [data-active="true"]')
    if (active !== null && typeof (active as HTMLElement).scrollIntoView === 'function') {
      ;(active as HTMLElement).scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  if (items.length === 0) {
    return (
      <div data-part="trigger-panel" data-kind={kind} role="listbox" aria-label={label} className={PANEL_CLASS}>
        <div className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {kind === 'mention' ? t('app.chat.mention.files.empty') : t('app.chat.mention.skills.empty')}
        </div>
      </div>
    )
  }

  return (
    <div data-part="trigger-panel" data-kind={kind} role="listbox" aria-label={label} className={PANEL_CLASS}>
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
