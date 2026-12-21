/*
 * Clipboard seam of the inspector (card E3): copies go through the injected
 * platform (`useOptionalPlatform().copyText`, the same seam the chat UI
 * uses), with a toast on success and on failure. Requires the app-level
 * ToastHost (mounted in App.tsx).
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@infinia/v2-ui'

import { useOptionalPlatform } from '../../../platform/PlatformProvider.js'

/** A copy function: writes through the platform seam and toasts the result. */
export function useCopy(): (text: string) => void {
  const platform = useOptionalPlatform()
  const toast = useToast()
  const { t } = useTranslation()
  return useCallback(
    (text: string) => {
      platform.copyText(text).then(
        () => {
          toast.success(t('app.workflow.builder.copy.done'))
        },
        () => {
          toast.error(t('app.workflow.builder.copy.failed'))
        },
      )
    },
    [platform, toast, t],
  )
}
