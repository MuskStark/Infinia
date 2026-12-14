/*
 * 「云服务」card of the settings profile page (specs/web R134, card R10.24):
 * the three shared fields (specs/store R1) rendered through the main agent's
 * `StoreConfigFields` / `useSaveStoreConfig` — the one save flow the store
 * settings dialog shares, so a refusal lands under the field it names (E252:
 * a 400 `INVALID_BODY` with `details.path:"url"` shows under the address
 * input) and the server's English message never reaches the page. The save
 * button sits on the card title's right edge; a refused save shows no
 * success toast, a saved or unchanged one refreshes `current`. The account
 * card reads the same configuration's `url` for the account-center link.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StoreConfig } from '@infinia/v2-protocol'

import { useOptionalApi } from '../../chat/session/api.js'
import { draftOf, StoreConfigFields, useSaveStoreConfig, type StoreConfigDraft } from '../../store/config/StoreConfigFields.js'
import { ACTION_BUTTON_CLASS } from '../controls.js'
import { SettingDivider, SettingGroup, SettingTitle } from '../appearance/primitives.js'

/** The draft shown while no configuration has loaded (fields stay disabled). */
const EMPTY_DRAFT: StoreConfigDraft = { url: '', storeKey: '', allowPrivate: false }

export interface CloudServiceCardProps {
  /** The loaded configuration; null while the GET is in flight or failed. */
  config: StoreConfig | null
}

export function CloudServiceCard({ config }: CloudServiceCardProps): ReactNode {
  const api = useOptionalApi()
  // The save hook needs the throwing useApi(); bare previews (no provider)
  // render the card with the fields disabled instead.
  if (api === null) {
    return (
      <CloudServiceCardShell saving={false} onSave={() => {}} saveDisabled>
        <StoreConfigFields value={EMPTY_DRAFT} onChange={() => {}} disabled />
      </CloudServiceCardShell>
    )
  }
  return <CloudServiceCardInner config={config} />
}

/** Title row + one divider + the caller's body, with the save button on the right. */
function CloudServiceCardShell({
  children,
  saving,
  onSave,
  saveDisabled,
}: {
  children: ReactNode
  saving: boolean
  onSave: () => void
  saveDisabled: boolean
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="account-page-card">
      <SettingGroup testId="cloud-service-card">
        <SettingTitle>
          {t('app.account.card.cloud')}
          <button
            type="button"
            data-part="cloud-config-save"
            disabled={saving || saveDisabled}
            onClick={onSave}
            className={ACTION_BUTTON_CLASS}
          >
            {saving ? '…' : t('app.account.save')}
          </button>
        </SettingTitle>
        <SettingDivider />
        {children}
      </SettingGroup>
    </div>
  )
}

function CloudServiceCardInner({ config }: { config: StoreConfig | null }): ReactNode {
  const { errors, saving, save, clearErrors } = useSaveStoreConfig()
  // `current` is the comparison base a save diffs against; it starts as the
  // GET answer and refreshes with every saved outcome (`unchanged` needs no
  // refresh — the loaded configuration already is the latest).
  const [current, setCurrent] = useState<StoreConfig | null>(null)
  const [draft, setDraft] = useState<StoreConfigDraft | null>(null)

  // Adopt the loaded configuration (the GET answer or a fresh refetch) until
  // the user has typed.
  useEffect(() => {
    if (config !== null) {
      setCurrent(config)
      setDraft((previous) => (previous === null ? draftOf(config) : previous))
    }
  }, [config])

  return (
    <CloudServiceCardShell
      saving={saving}
      saveDisabled={draft === null || current === null}
      onSave={() => {
        if (draft === null || current === null) return
        void save(draft, current).then((outcome) => {
          // A refused save keeps everything as is (the fields name the
          // refusal); `saved` refreshes both the base and the fields.
          if (outcome.kind === 'saved') {
            setCurrent(outcome.config)
            setDraft(draftOf(outcome.config))
            clearErrors()
          }
        })
      }}
    >
      <StoreConfigFields
        value={draft ?? EMPTY_DRAFT}
        onChange={(next) => {
          setDraft(next)
        }}
        errors={errors}
        disabled={saving || draft === null}
      />
    </CloudServiceCardShell>
  )
}
