import type { TFunction } from 'i18next'
import type { DialogApi } from '@infinia/v2-ui'

/**
 * The confirm every restore asks for first (the three entry points of the
 * data page): a staged restore replaces ALL current data when the app next
 * starts, so one click must never be enough.
 */
export function confirmRestore(dialog: DialogApi, t: TFunction): Promise<boolean> {
  return dialog
    .confirm({
      title: t('app.settings.data.restoreConfirmTitle'),
      message: t('app.settings.data.restoreConfirmMessage'),
      confirmLabel: t('app.settings.data.restore'),
      cancelLabel: t('app.common.cancel'),
    })
    .then((confirmed) => confirmed)
}
