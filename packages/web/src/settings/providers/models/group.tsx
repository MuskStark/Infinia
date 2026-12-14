// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelListGroup.tsx` — the collapsible header
// (chevron + group label + count) is kept with keyboard activation and
// controlled open state; the upstream whole-group DELETE button became a
// whole-group enable Switch (models cannot be deleted in this product, R65)
// whose click/keys do not bubble to the header, the fallback group label
// resolves through i18n instead of the TFunction registry, and the heroui/
// lucide classes were remapped to design/ui-v1 tokens with a locally drawn
// chevron.
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '@infinia/v2-ui'

import { ChevronRightIcon } from '../list/icons.js'
import { UNGROUPED_MODEL_GROUP_KEY } from './derived.js'

export interface ModelListGroupProps {
  /** The derived group name; the ungrouped sentinel renders as 其他. */
  groupName: string
  /** Member count shown in the header. */
  count: number
  /** Controlled open state (the list owns it, R64). */
  open: boolean
  /** True when every member's effective `enabled` is true. */
  groupEnabled: boolean
  /** Whole-group switch disabled while a PATCH is in flight or api is null. */
  disabled?: boolean
  onToggleOpen(): void
  onToggleEnabled(enabled: boolean): void
}

/**
 * The model group's collapsible header card (R64): chevron · group name ·
 * member count · whole-group enable switch. The header row toggles the body
 * (Enter/Space included); the switch toggles every member in one PATCH and
 * never flips the header.
 */
export function ModelListGroup({
  groupName,
  count,
  open,
  groupEnabled,
  disabled = false,
  onToggleOpen,
  onToggleEnabled,
}: ModelListGroupProps): ReactNode {
  const { t } = useTranslation()
  const label = groupName === UNGROUPED_MODEL_GROUP_KEY ? t('app.providers.models.group.ungrouped') : groupName

  return (
    <div data-part="model-group" data-group={groupName} className="rounded-[var(--r-sm)] border border-[color:var(--border)]">
      {/* A div[role=button]: the Radix switch nests a real <button>, which a
          native header button could not contain. */}
      <div
        role="button"
        tabIndex={0}
        data-part="model-group-header"
        aria-expanded={open}
        onClick={onToggleOpen}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') onToggleOpen()
        }}
        className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[var(--r-sm)] px-3 text-left transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <ChevronRightIcon
          className={`h-3 w-3 shrink-0 text-[color:var(--text-3)] transition-transform ${open ? 'rotate-90' : ''}`}
        />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
          {label}
        </span>
        <span className="shrink-0 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{count}</span>
        {/* R64: the group switch lives in the header but must not toggle it. */}
        <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Switch
            data-part="model-group-switch"
            aria-label={t('app.providers.models.group.enable')}
            checked={groupEnabled}
            disabled={disabled}
            onCheckedChange={onToggleEnabled}
          />
        </span>
      </div>
    </div>
  )
}
