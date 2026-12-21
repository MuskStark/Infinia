/*
 * The builder's floating panel chrome (card E2, the original's panels): 360px
 * wide, inset 14px from the stage's top and bottom, radius 12, 16px padding,
 * a big shadow; left (the palette) or right (everything else); a header
 * title row with the close button. At most one panel is open — the shell
 * guarantees that by holding a single `BuilderPanel` value.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const PANEL_BASE =
  'absolute inset-y-[14px] z-20 flex w-[360px] flex-col rounded-[var(--r-md)] bg-[color:var(--bg)] p-4 shadow-[var(--shadow-md)]'

export interface FloatingPanelProps {
  side: 'left' | 'right'
  title: string
  /** The test hook the panel mounts with (data-part). */
  part: string
  onClose(): void
  children: ReactNode
}

export function FloatingPanel({ side, title, part, onClose, children }: FloatingPanelProps): ReactNode {
  const { t } = useTranslation()
  return (
    <aside data-part={part} aria-label={title} className={PANEL_BASE + (side === 'left' ? ' left-[14px]' : ' right-[14px]')}>

      <div className="flex items-center gap-2 pb-2">
        <h2 className="min-w-0 flex-1 truncate text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">{title}</h2>
        <button
          type="button"
          data-part="builder-panel-close"
          aria-label={t('app.common.close')}
          title={t('app.common.close')}
          onClick={onClose}
          className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-[var(--r-sm)] border-0 bg-transparent text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
            <path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {/* The body scrolls inside the fixed-height panel; nothing may spill past the stage. */}
      <div data-part="builder-panel-body" className="min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </aside>
  )
}
