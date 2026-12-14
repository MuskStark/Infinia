// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: rewritten for the Infinia stack — the Redux/SWR enable hook became a direct optimistic PATCH over the injected Api and the shared providers cache (rollback+toast). Card U3 (specs/web R76, Cherry 2.2.6 ProviderHeader): the row is the static display name (localized preset label while the stored name is still the registry default; a renamed instance or a custom provider shows its stored name) + a disabled collapse icon (upstream's panel-collapse affordance has no Infinia behaviour yet — rendered, not wired) + the enable switch at the far right. The avatar, the inline rename input, the official-website link, the 启用 label and the header 「…」 menu are gone — renaming lives in the editor drawer (R62) and removal in the row menu (R55, same confirm + DELETE).
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { Switch, useToast } from '@infinia/v2-ui'

import { providerDisplayName } from '../presets.js'

export interface ProviderHeaderProps {
  provider: Provider
  /** Api seam; `null` disables the switch. */
  api: Api | null
  /** Called with the optimistic guess, the server answer or the rollback. */
  onSaved(provider: Provider): void
}

const HEADING_CLASS =
  'm-0 min-w-0 truncate text-[length:var(--fs-15)] font-semibold leading-tight text-[color:var(--text)]'

const ICON_BUTTON_CLASS =
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 ' +
  'bg-transparent p-0 text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-30 focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none [&_svg]:h-3.5 [&_svg]:w-3.5'

/** Stroke panel-collapse glyph (web draws its icons locally; R76). */
function CollapseIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
      <path d="m15.5 10-2 2 2 2" />
    </svg>
  )
}

/**
 * The detail header row (specs/web R50/R51/R76, card U3): static name ·
 * collapse icon (rendered, not wired) · the 启用 switch at the far right.
 * The switch patches exactly `{enabled}` (absent field = enabled) with an
 * optimistic cache write and a rollback on failure; while the body below is
 * dimmed by the pane, this row stays interactive so the provider can be
 * re-enabled.
 */
export function ProviderHeader({ provider, api, onSaved }: ProviderHeaderProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const [toggling, setToggling] = useState(false)

  // Ported useProviderEnable: patch exactly {enabled}; the optimistic write
  // lands through onSaved (the page's cache), failures roll it back.
  const toggleEnabled = (enabled: boolean): void => {
    if (api === null || toggling) return
    setToggling(true)
    onSaved({ ...provider, enabled })
    api.providers
      .updateProvider(provider.id, { enabled })
      .then(onSaved)
      .catch(() => {
        onSaved(provider)
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setToggling(false)
      })
  }

  return (
    <div data-part="provider-header" className="flex min-h-7 items-center gap-1.5">
      <h1 data-part="provider-heading" className={HEADING_CLASS}>
        {providerDisplayName(provider, t)}
      </h1>
      {/* R76: Cherry's collapse affordance — no Infinia behaviour to wire
          yet, rendered 1:1 and disabled. */}
      <button
        type="button"
        data-part="provider-collapse"
        aria-label={t('app.providers.header.collapse')}
        disabled
        className={ICON_BUTTON_CLASS}
      >
        <CollapseIcon />
      </button>
      <span className="ml-auto flex shrink-0 items-center">
        <Switch
          checked={provider.enabled !== false}
          disabled={api === null || toggling}
          aria-label={t('app.providers.header.enable')}
          onCheckedChange={toggleEnabled}
        />
      </span>
      {/* R51: the disabled state keeps its muted consequence note (the R76
          revision removed the header chrome, not this note). */}
      {provider.enabled === false ? (
        <p data-part="provider-disabled-note" className="mt-1 w-full text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.providers.header.disabledNote')}
        </p>
      ) : null}
    </div>
  )
}
