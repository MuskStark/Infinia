// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListItem.tsx` (+ its C1 pass as the plain row of
// `ProviderListItemWithContextMenu.tsx`) — avatar + name + status dot +
// selected/aria-current state are kept, and card C2 restores the trailing
// slot: the enabled dot fades out on row hover/row focus while the 「…」
// action trigger (built here, wrapped by the caller via `renderMenuButton`)
// fades in (`group/row` contract). Card U3 (specs/web R75) reshapes the row
// to Cherry's single-line metrics: 32px pill with the framed brand icon, no
// type subtitle, `--bg-muted` selected/hover ground, and the name gains
// weight only while selected. The drag handle, dragging state and reorder
// props stay dropped; the root is a `role="button"` div like upstream so the
// trigger can nest inside, with the same Enter/Space guard that keeps inner
// keydowns from double-firing; classes are Infinia tokens.
import type { Provider } from '@infinia/v2-protocol'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ProviderIcon } from '@infinia/v2-ui'

import { KebabIcon } from './icons.js'
import { isProviderEnabled } from './partition.js'
import { providerDisplayName } from '../presets.js'
import type { ProviderPreset } from '../presets.js'

// R75 (card U3): Cherry's `providerListItemFrame` + `itemIdle`/`itemSelected`
// — a 32px single-line pill, transparent border, muted grey on hover and on
// the selected row; keyboard focus gets the focus ring.
const ROW_CLASS =
  'mt-1 flex h-8 w-full cursor-pointer items-center justify-between rounded-[10px] border border-transparent py-0 pr-2.5 pl-0.5 text-left shadow-none outline-none transition-[color,border-color] hover:bg-[color:var(--bg-muted)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const ROW_ACTIVE = 'bg-[color:var(--bg-muted)]'

// Cherry's `SETTINGS_LIST_ICON_FRAME_CLASS` + 26px avatar: a bordered,
// rounded square centring the 20px brand glyph; the letter fallback uses the
// same frame so custom providers align with preset ones.
const ICON_FRAME_CLASS =
  'flex h-[26px] w-[26px] shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-[color:var(--border)] text-[length:var(--fs-12)] text-[color:var(--text-2)]'

// Cherry's `itemLabel`: normal weight, medium only on the selected row.
const LABEL_CLASS =
  'min-w-0 flex-1 truncate pl-2.5 text-[length:var(--fs-14)] leading-[1.35] text-[color:var(--text)] font-normal group-data-[selected=true]/row:font-medium'

// The trailing slot (upstream itemTrailingSlot) hosts the dot and the kebab
// in the same spot; the trigger is hidden until the row is hovered or
// focused (upstream itemMoreActions, token-mapped).
const TRAILING_SLOT_CLASS = 'relative -mr-1 ml-1 flex size-5 shrink-0 items-center justify-center'
const MENU_BUTTON_CLASS =
  'flex size-5 cursor-pointer items-center justify-center rounded-[var(--r-sm)] text-[color:var(--text-3)] opacity-0 ' +
  'transition-[color,opacity,background-color] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-3.5 [&_svg]:w-3.5'
const ENABLED_DOT_CLASS =
  'pointer-events-none absolute right-1.5 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-[color:var(--success)] transition-opacity ' +
  'group-hover/row:opacity-0 group-focus-within/row:opacity-0'

/** The framed brand icon (preset) or the letter fallback (custom providers). */
function RowIcon({ id, name, presetId }: { id: string; name: string; presetId: string | null }): ReactNode {
  if (presetId !== null) {
    return (
      <span className={ICON_FRAME_CLASS}>
        <ProviderIcon presetId={presetId} name={name} className="rounded-[4px]" />
      </span>
    )
  }
  return (
    <span
      role="img"
      aria-label={name}
      data-provider-icon={id}
      data-provider-icon-fallback="true"
      className={ICON_FRAME_CLASS}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

export interface ProviderRowProps {
  provider: Provider
  selected: boolean
  onSelect(providerId: string): void
  /** Ref registry for the selected-row scroll-into-view (R49). */
  onSetRef?(providerId: string, element: HTMLDivElement | null): void
  /** Opens the row's action menu; `undefined` renders no trigger (R53). */
  onOpenMenu?(): void
  /** Wraps the trigger (e.g. in a DropdownMenu); default renders it bare. */
  renderMenuButton?(button: ReactNode): ReactNode
}

/**
 * One provider row (R49/R53/R75): framed brand icon, single-line display
 * name, trailing slot — enabled status dot fading out for the 「…」 action
 * trigger on hover/focus; click (or Enter/Space on the row) selects, the
 * selected row carries `aria-current="page"` (R37).
 */
export function ProviderRow({
  provider,
  selected,
  onSelect,
  onSetRef,
  onOpenMenu,
  renderMenuButton,
}: ProviderRowProps): ReactNode {
  const { t } = useTranslation()
  const enabled = isProviderEnabled(provider)
  const presetId = provider.presetId ?? null

  const handleRowKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Only intercept Enter / Space when the row itself is focused — a
    // keydown on the inner trigger bubbles here, and preventDefault would
    // suppress its native activation (upstream's guard).
    if (event.currentTarget !== event.target) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(provider.id)
    }
  }

  const menuButton =
    onOpenMenu !== undefined ? (
      <button
        type="button"
        data-part="provider-row-menu"
        data-provider-id={provider.id}
        aria-label={t('app.providers.row.actions')}
        onClick={(event) => {
          event.stopPropagation()
          onOpenMenu()
        }}
        className={MENU_BUTTON_CLASS}
      >
        <KebabIcon />
      </button>
    ) : null

  return (
    <div
      role="button"
      tabIndex={0}
      ref={(element) => {
        onSetRef?.(provider.id, element)
      }}
      aria-current={selected ? 'page' : undefined}
      data-part="provider-row"
      data-provider-id={provider.id}
      onClick={() => {
        onSelect(provider.id)
      }}
      onKeyDown={handleRowKeyDown}
      className={`${ROW_CLASS} group/row relative ${selected ? ROW_ACTIVE : ''}`}
    >
      <RowIcon id={provider.id} name={provider.name} presetId={presetId} />
      <span data-part="provider-row-label" className={LABEL_CLASS}>
        {providerDisplayName(provider, t)}
      </span>
      <span data-part="provider-row-trailing" className={TRAILING_SLOT_CLASS}>
        {enabled ? <span aria-hidden data-part="provider-enabled-dot" className={ENABLED_DOT_CLASS} /> : null}
        {menuButton !== null
          ? renderMenuButton !== undefined
            ? renderMenuButton(menuButton)
            : menuButton
          : null}
      </span>
    </div>
  )
}

export interface ProviderPlaceholderRowProps {
  preset: ProviderPreset
  /** The localized label the row shows (i18n; registry name fallback). */
  label: string
  onCreate(): void
  /** Ref registry key (`preset:<id>`) — placeholders never select. */
  onSetRef?(key: string, element: HTMLDivElement | null): void
  /** Opens the placeholder's single-entry menu; absent renders no trigger. */
  onOpenMenu?(): void
  /** Wraps the trigger like the instance row's slot. */
  renderMenuButton?(button: ReactNode): ReactNode
}

/**
 * One catalogue placeholder row (R74, card U3): the preset's brand icon and
 * localized label with no dot and no subtitle; click creates the preset
 * instance (the picker's one-click semantics) and the trailing kebab offers
 * the same 添加 entry. Cherry renders these as ordinary provider rows — ours
 * differ only in the actions they carry.
 */
export function ProviderPlaceholderRow({
  preset,
  label,
  onCreate,
  onSetRef,
  onOpenMenu,
  renderMenuButton,
}: ProviderPlaceholderRowProps): ReactNode {
  const { t } = useTranslation()

  const menuButton =
    onOpenMenu !== undefined ? (
      <button
        type="button"
        data-part="provider-row-menu"
        data-preset-id={preset.id}
        aria-label={t('app.providers.row.actions')}
        onClick={(event) => {
          event.stopPropagation()
          onOpenMenu()
        }}
        className={MENU_BUTTON_CLASS}
      >
        <KebabIcon />
      </button>
    ) : null

  return (
    <div
      role="button"
      tabIndex={0}
      ref={(element) => {
        onSetRef?.(`preset:${preset.id}`, element)
      }}
      data-part="provider-row"
      data-preset-placeholder={preset.id}
      onClick={onCreate}
      onKeyDown={(event) => {
        if (event.currentTarget !== event.target) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onCreate()
        }
      }}
      className={`${ROW_CLASS} group/row relative`}
    >
      <span className={ICON_FRAME_CLASS}>
        <ProviderIcon presetId={preset.id} name={label} className="rounded-[4px]" />
      </span>
      <span data-part="provider-row-label" className={LABEL_CLASS}>
        {label}
      </span>
      <span data-part="provider-row-trailing" className={TRAILING_SLOT_CLASS}>
        {menuButton !== null
          ? renderMenuButton !== undefined
            ? renderMenuButton(menuButton)
            : menuButton
          : null}
      </span>
    </div>
  )
}
