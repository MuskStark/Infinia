// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListGroup.tsx` — the collapsible header (preset icon + catalogue
// label + member count + enabled dot + chevron) and the expanded body are
// kept; the ReorderableList body, drag handles, add-another row and the
// dnd test attributes were dropped (no list reorder in this card; the
// add-another entry arrives in card C2); the preset label resolves from the
// bundled catalogue (now through the localized preset label, R74) and the
// heroui classes became Infinia tokens.
import type { Provider } from '@infinia/v2-protocol'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ProviderIcon } from '@infinia/v2-ui'

import { ChevronRightIcon } from './icons.js'
import { isProviderEnabled } from './partition.js'
import { providerPresetOf, presetLabel } from '../presets.js'

export interface ProviderListGroupProps {
  presetId: string
  members: [Provider, ...Provider[]]
  expanded: boolean
  containsSelected: boolean
  onToggle(): void
  /** Renders one member row (the same renderer the flat list uses). */
  renderItem(provider: Provider): ReactNode
}

/**
 * Collapsible group for ≥2 providers sharing a `presetId` (R48). Collapsed
 * by default; the header highlights while it hides the selected member.
 */
export function ProviderListGroup({
  presetId,
  members,
  expanded,
  containsSelected,
  onToggle,
  renderItem,
}: ProviderListGroupProps): ReactNode {
  const { t } = useTranslation()
  const bodyId = useId()
  const preset = providerPresetOf(presetId)
  const label = preset !== undefined ? presetLabel(preset, t) : presetId
  const hasEnabledMember = members.some((member) => isProviderEnabled(member))
  return (
    <div className="w-full">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={bodyId}
        data-testid={`provider-list-group-${presetId}`}
        data-has-selected={containsSelected ? 'true' : 'false'}
        onClick={onToggle}
        className={`mt-1 flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--r-sm)] border-0 px-2.5 py-2 text-left transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ${
          !expanded && containsSelected ? 'bg-[color:var(--accent-soft)]' : ''
        }`}
      >
        <ProviderIcon presetId={presetId} name={label} />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">
          {label}
        </span>
        <span className="shrink-0 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{members.length}</span>
        {hasEnabledMember ? (
          <span
            aria-hidden
            data-testid={`provider-list-group-enabled-dot-${presetId}`}
            className="size-1.5 shrink-0 rounded-full bg-[color:var(--success)]"
          />
        ) : null}
        <ChevronRightIcon
          className={`h-3 w-3 shrink-0 text-[color:var(--text-3)] transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
      </button>
      {expanded ? (
        <div id={bodyId} data-part="provider-list-group-body" className="mt-1 flex flex-col pl-3.5">
          {members.map((member) => (
            <div key={member.id}>{renderItem(member)}</div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
