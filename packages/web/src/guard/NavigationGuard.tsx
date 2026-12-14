// Navigation guard (card F1.7). Mounted once at the router root: while any
// page has registered unsaved changes (guard/unsavedChanges), every route
// change is intercepted and a confirm dialog decides whether it proceeds.
// TanStack Router's useBlocker (v1.170 supports the async shouldBlockFn)
// resolves the navigation only when the dialog confirms; cancelling keeps
// the current page. Dialog copy is i18n-only (app.guard.*).
//
// Page unload (specs/web R123): the library cancels every unload while a
// blocker is registered unless told otherwise, and a desktop shell drops a
// cancelled unload without a word (no reload, no close, no quit). So the
// unload is held only while changes are really unsaved.
//
// The dialog requirement degrades quietly: a bare shell without the F1.4
// DialogHost (nav/tabs/route tests, previews) renders no guard instead of
// crashing — the real app always mounts DialogHost above the router, so the
// guard is armed there.
import { useBlocker } from '@tanstack/react-router'
import { Component, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDialog } from '@infinia/v2-ui'

import { hasUnsavedChanges } from './unsavedChanges.js'

/** Renders null instead of a child that threw (missing provider seam). */
class DegradeQuietly extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

function GuardInner(): null {
  const { t } = useTranslation()
  const dialog = useDialog()
  useBlocker({
    shouldBlockFn: async () => {
      if (!hasUnsavedChanges()) return false
      const leave = await dialog.confirm({
        title: t('app.guard.unsaved.title'),
        message: t('app.guard.unsaved.message'),
        confirmLabel: t('app.guard.unsaved.confirm'),
        cancelLabel: t('app.guard.unsaved.cancel'),
      })
      return !leave // confirm → let it through; cancel → block
    },
    enableBeforeUnload: () => hasUnsavedChanges(),
  })
  return null
}

export function NavigationGuard(): ReactNode {
  return (
    <DegradeQuietly>
      <GuardInner />
    </DegradeQuietly>
  )
}
