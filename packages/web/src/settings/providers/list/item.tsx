// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListItemWithContextMenu.tsx` — the per-row action menu (编辑 /
// 复制 / 删除 / preset rows' 再添加一个) kept as one controlled DropdownMenu
// over the row's 「…」 trigger (the parent no longer tracks one-open-row
// state; each row owns its menu). Upstream's right-click CommandContextMenu
// layer, the two-popup mutex machinery and the drag state were dropped (web
// has no command layer; reorder is out of scope), the lucide icons became
// text-only items matching the detail header's menu, and the labels moved to
// the `app.providers.row.*` i18n keys. Card C6 (R62): 编辑 reports to the
// optional `onEdit` (opens the editor drawer for the EXISTING provider,
// upstream `onEdit` → startEdit) instead of only selecting; rows without an
// `onEdit` keep the select-only fallback.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Provider } from '@infinia/v2-protocol'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@infinia/v2-ui'

import { ProviderRow } from './row.js'

// Same danger treatment as the detail header's remove item (R50).
const DANGEROUS_ITEM_CLASS =
  'text-[color:var(--danger)] data-[highlighted]:text-[color:var(--danger)] focus:text-[color:var(--danger)]'

export interface ProviderRowWithContextMenuProps {
  provider: Provider
  selected: boolean
  onSelect(providerId: string): void
  /** R62: opens the editor drawer for this row; absent = select-only fallback. */
  onEdit?(): void
  /** R54: POST the copy, toast the keyless note, select it. */
  onDuplicate(): void
  /** R56: preset instances only; `undefined` hides the entry. */
  onAddAnother?(): void
  /** R55: confirm dialog, then DELETE; the page handles cache + selection. */
  onDelete(): void
  /** Ref registry for the selected-row scroll-into-view (R49). */
  onSetRef?(providerId: string, element: HTMLDivElement | null): void
}

/**
 * One provider row with its 「…」 action menu (R53/R62): 编辑 opens the
 * editor drawer for the existing provider, 复制 duplicates it keyless and
 * disabled, 删除 opens the R19 confirm, and preset instances additionally
 * offer 再添加一个 (R56). The trigger sits in the row's trailing slot and
 * only shows while the row is hovered/focused.
 */
export function ProviderRowWithContextMenu({
  provider,
  selected,
  onSelect,
  onEdit,
  onDuplicate,
  onAddAnother,
  onDelete,
  onSetRef,
}: ProviderRowWithContextMenuProps): ReactNode {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)

  const renderMenuButton = (button: ReactNode): ReactNode => (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      {/* The menu content is a React portal whose synthetic clicks bubble
          through the React tree — i.e. through the row's onClick. Stop them
          here: picking a menu item must never select the row (R53). */}
      <DropdownMenuContent
        align="end"
        onClick={(event) => {
          event.stopPropagation()
        }}
      >
        <DropdownMenuItem
          data-part="provider-row-menu-edit"
          onSelect={() => {
            if (onEdit !== undefined) {
              onEdit()
              return
            }
            onSelect(provider.id)
          }}
        >
          {t('app.providers.row.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-part="provider-row-menu-duplicate"
          onSelect={onDuplicate}
        >
          {t('app.providers.row.duplicate')}
        </DropdownMenuItem>
        {onAddAnother !== undefined ? (
          <DropdownMenuItem
            data-part="provider-row-menu-add-another"
            onSelect={onAddAnother}
          >
            {t('app.providers.row.addAnother')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem data-part="provider-row-menu-delete" className={DANGEROUS_ITEM_CLASS} onSelect={onDelete}>
          {t('app.providers.row.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <ProviderRow
      provider={provider}
      selected={selected}
      onSelect={onSelect}
      {...(onSetRef !== undefined ? { onSetRef } : {})}
      onOpenMenu={() => {
        setMenuOpen(true)
      }}
      renderMenuButton={renderMenuButton}
    />
  )
}
