/*
 * The palette (card E2, the original's left panel): header "Add node", a
 * search box, the drag/double-click hint, the "Flow Control" section with
 * the single Start button, then the catalog tools grouped by category —
 * collapsible sections with an uppercase 10px title and a count; rows carry
 * a 30px colour-tinted icon tile, the humanised title and a two-line
 * clamped description. A row adds on a single click (R34: 单击或回车 — the
 * row is a button, so Enter on it is the same click) and drags (NODE_MIME).
 * A double-click is two clicks a few ms apart: only the first adds. `n`
 * focuses the search (focusRequest).
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { PaletteItem, ToolCategory } from './contracts.js'
import { NODE_MIME } from './contracts.js'
import { titleCase } from './humanize.js'
import { KIND_COLORS } from './model.js'

export interface PaletteProps {
  items: readonly PaletteItem[]
  /** True while the graph already has its single start node. */
  startExists: boolean
  /** Bumped when the shell's `n` shortcut opens the palette. */
  focusRequest: number
  onAdd(item: PaletteItem): void
  onAddStart(): void
  onClose(): void
}

const CATEGORY_ORDER: readonly ToolCategory[] = ['ai', 'files', 'commands', 'web', 'computer', 'interaction', 'mcp', 'other']

const CATEGORY_KEY: Record<ToolCategory, string> = {
  ai: 'app.workflow.builder.cat.ai',
  files: 'app.workflow.builder.cat.files',
  commands: 'app.workflow.builder.cat.commands',
  web: 'app.workflow.builder.cat.web',
  computer: 'app.workflow.builder.cat.computer',
  interaction: 'app.workflow.builder.cat.interaction',
  mcp: 'app.workflow.builder.cat.mcp',
  other: 'app.workflow.builder.cat.other',
}

const SECTION_TITLE_CLASS =
  'flex w-full cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1 py-1 text-left text-[10px] font-semibold uppercase tracking-wide text-[color:var(--text-3)] hover:bg-[color:var(--bg-hover)]'

const ROW_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-[var(--r-md)] border-0 bg-transparent px-1 py-1.5 text-left hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const TILE_CLASS = 'grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[var(--r-sm)] text-white'

/** Clicks closer than this count as one double-click and add one node. */
const DOUBLE_CLICK_MS = 350

function PaletteRow({ item, onAdd }: { item: PaletteItem; onAdd(item: PaletteItem): void }): ReactNode {
  const colour = KIND_COLORS[item.category]
  const addedAt = useRef(0)
  const add = (): void => {
    const now = Date.now()
    if (now - addedAt.current < DOUBLE_CLICK_MS) return
    addedAt.current = now
    onAdd(item)
  }
  // The builtin kinds carry i18n keys; resolve them here, where the row renders.
  const { t } = useTranslation()
  return (
    <button
      type="button"
      data-part="builder-palette-item"
      data-palette-key={item.key}
      className={ROW_CLASS}
      draggable
      onDragStart={(event: DragEvent<HTMLButtonElement>) => {
        event.dataTransfer.setData(NODE_MIME, JSON.stringify(item.add))
        event.dataTransfer.effectAllowed = 'move'
      }}
      onClick={add}
      title={`${displayName(item.title, t)} — ${displayText(item.description, t)}`}
    >
      <span className={TILE_CLASS} style={{ background: colour }} aria-hidden>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">{displayName(item.title, t)}</span>
        <span className="line-clamp-2 block text-[length:var(--fs-12)] leading-4 text-[color:var(--text-3)]">{displayText(item.description, t)}</span>
      </span>
    </button>
  )
}

/** An item's title: a builtin kind's i18n key resolved, else the humanised tool name. */
function displayName(title: string, t: (key: string) => string): string {
  return title.startsWith('app.') ? t(title) : titleCase(title)
}

/** An item's description: resolved when it is an i18n key, else the catalog text. */
function displayText(text: string, t: (key: string) => string): string {
  return text.startsWith('app.') ? t(text) : text
}

function Section({
  id,
  title,
  count,
  collapsed,
  onToggle,
  children,
}: {
  id: string
  title: string
  count: number
  collapsed: boolean
  onToggle(id: string): void
  children: ReactNode
}): ReactNode {
  return (
    <section data-part="builder-palette-section" data-section={id} className="mt-1">
      <button type="button" className={SECTION_TITLE_CLASS} aria-expanded={!collapsed} onClick={() => onToggle(id)}>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          width="10"
          height="10"
          className={'transition-transform ' + (collapsed ? '' : 'rotate-90')}
        >
          <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="flex-1">{title}</span>
        <span>{count}</span>
      </button>
      {collapsed ? null : children}
    </section>
  )
}

export function Palette({ items, startExists, focusRequest, onAdd, onAddStart, onClose }: PaletteProps): ReactNode {
  const { t } = useTranslation()
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  // Session-oriented agent tools stay hidden until the user asks for all tools.
  const [showAll, setShowAll] = useState(false)
  const hiddenCount = items.filter((item) => item.hidden === true).length

  useEffect(() => {
    searchRef.current?.focus()
  }, [focusRequest])

  const needle = filter.trim().toLowerCase()
  const visible = useMemo(
    () =>
      items
        .filter((item) => showAll || item.hidden !== true)
        .filter(
          (item) =>
            displayName(item.title, t).toLowerCase().includes(needle) || displayText(item.description, t).toLowerCase().includes(needle),
        ),
    [items, needle, showAll, t],
  )
  const grouped = useMemo(() => {
    const map = new Map<ToolCategory, PaletteItem[]>()
    for (const item of visible) {
      const list = map.get(item.category) ?? []
      list.push(item)
      map.set(item.category, list)
    }
    return map
  }, [visible])

  const toggle = (id: string): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <>
      <input
        ref={searchRef}
        type="search"
        data-part="builder-palette-search"
        value={filter}
        placeholder={t('app.workflow.builder.palette.search')}
        aria-label={t('app.workflow.builder.palette.searchLabel')}
        onChange={(event) => {
          setFilter(event.target.value)
        }}
        className="h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      />
      <p className="mt-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {t('app.workflow.builder.palette.hint')}
      </p>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto pr-0.5">
        <Section
          id="flow"
          title={t('app.workflow.builder.palette.flow')}
          count={1}
          collapsed={collapsed.has('flow')}
          onToggle={toggle}
        >
          <button
            type="button"
            data-part="builder-palette-start"
            disabled={startExists}
            onClick={onAddStart}
            className={ROW_CLASS + (startExists ? ' cursor-not-allowed opacity-60' : '')}
          >
            <span className={TILE_CLASS} style={{ background: KIND_COLORS.start }} aria-hidden>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M5 3.5v9l7-4.5-7-4.5Z" fill="currentColor" />
              </svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
                {t('app.workflow.builder.palette.addStart')}
              </span>
              <span className="line-clamp-2 block text-[length:var(--fs-12)] leading-4 text-[color:var(--text-3)]">
                {startExists
                  ? t('app.workflow.builder.palette.startExists')
                  : t('app.workflow.builder.palette.addStartHint')}
              </span>
            </span>
          </button>
        </Section>
        {visible.length === 0 ? (
          <p data-part="builder-palette-empty" className="px-1 py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.workflow.builder.palette.empty')}
          </p>
        ) : (
          CATEGORY_ORDER.map((category) => {
            const group = grouped.get(category)
            if (group === undefined || group.length === 0) return null
            return (
              <Section
                key={category}
                id={category}
                title={t(CATEGORY_KEY[category])}
                count={group.length}
                collapsed={collapsed.has(category)}
                onToggle={toggle}
              >
                {group.map((item) => (
                  <PaletteRow key={item.key} item={item} onAdd={onAdd} />
                ))}
              </Section>
            )
          })
        )}
        {hiddenCount > 0 ? (
          <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 py-1 text-[length:var(--fs-12)] text-[color:var(--text-2)]">
            <input
              type="checkbox"
              data-part="builder-palette-show-all"
              checked={showAll}
              onChange={(event) => setShowAll(event.currentTarget.checked)}
            />
            {t('app.workflow.builder.palette.showAll', { count: hiddenCount })}
          </label>
        ) : null}
      </div>
    </>
  )
}
