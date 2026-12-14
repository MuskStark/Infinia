// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `useProviderDelete.ts` — upstream's thin `deleteProviderById` store wrapper
// became the full Infinia flow: the R19 confirm dialog through the dialog
// host (the fallback note is required copy), the DELETE over the injected
// Api, the `onDeleted` callback the page uses for its cache/selection
// updates, and a failure toast with no state change. The upstream
// custom-logo cleanup comment is moot (icons resolve from the preset
// catalogue; nothing is stored per row).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

export interface UseProviderDeleteOptions {
  /** Api seam; `null` disables the action. */
  api: Api | null
  /** Called after the DELETE succeeded; the page drops the row + selection (R55). */
  onDeleted(providerId: string): void
}

/**
 * The row menu's 删除 action (R55): R19's confirm dialog (cancel = no
 * request), then `DELETE /providers/:id`; failures only toast — the cache
 * and the selection stay untouched.
 */
export function useProviderDelete({ api, onDeleted }: UseProviderDeleteOptions): {
  removeProvider(provider: Provider): void
} {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const [deleting, setDeleting] = useState(false)

  const removeProvider = (provider: Provider): void => {
    if (api === null || deleting) return
    void dialog
      .confirm({
        title: t('app.providers.remove.title'),
        message: t('app.providers.remove.confirm'),
        confirmLabel: t('app.providers.remove.confirmLabel'),
        cancelLabel: t('app.providers.remove.cancelLabel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return
        setDeleting(true)
        api.providers
          .deleteProvider(provider.id)
          .then(() => {
            onDeleted(provider.id)
          })
          .catch(() => {
            toast.error(t('app.providers.remove.failed'))
          })
          .finally(() => {
            setDeleting(false)
          })
      })
  }

  return { removeProvider }
}
