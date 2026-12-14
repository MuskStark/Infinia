/*
 * F7.2 self-drawn window controls (spec S-20 R22): Windows/Linux run
 * frameless, so the renderer draws minimize/maximize/close and drives them
 * through `platform.windowControls()` — the `platform:windowControl` channel;
 * the real window action always executes in the main process. The strip sits
 * fixed at the top-right of the shell, is an `-webkit-app-region: drag`
 * area (36 px top bar) with `no-drag` buttons, and renders nothing in the
 * browser or on macOS (system traffic lights).
 */
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { useDesktopChrome } from './desktopChrome.js'

const BUTTON_CLASS =
  'grid h-9 w-11 cursor-pointer place-items-center border-0 bg-transparent p-0 ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[14px] [&_svg]:w-[14px]'

const CLOSE_CLASS = BUTTON_CLASS + ' hover:!bg-[color:var(--danger)] hover:!text-[color:var(--bg)]'

function MinIcon(): ReactNode {
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <path d="M2 7h10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function MaxIcon(): ReactNode {
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <rect x="2.7" y="2.7" width="8.6" height="8.6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

function CloseIcon(): ReactNode {
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      <path d="M3 3l8 8M11 3l-8 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function WindowControls(): ReactNode {
  const { t } = useTranslation()
  const platform = useOptionalPlatform()
  const { desktop, macLike } = useDesktopChrome()
  if (!desktop || macLike) return null
  const controls = platform.windowControls()
  const noDrag = { WebkitAppRegion: 'no-drag' } as CSSProperties
  return (
    <div
      data-part="window-controls"
      className="fixed right-0 top-0 z-50 flex h-9 items-center"
      style={{ WebkitAppRegion: 'drag' } as CSSProperties}
    >
      <button
        type="button"
        data-part="window-minimize"
        aria-label={t('app.titlebar.minimize')}
        title={t('app.titlebar.minimize')}
        style={noDrag}
        className={BUTTON_CLASS}
        onClick={() => {
          void controls.minimize()
        }}
      >
        <MinIcon />
      </button>
      <button
        type="button"
        data-part="window-maximize"
        aria-label={t('app.titlebar.maximize')}
        title={t('app.titlebar.maximize')}
        style={noDrag}
        className={BUTTON_CLASS}
        onClick={() => {
          void controls.maximize()
        }}
      >
        <MaxIcon />
      </button>
      <button
        type="button"
        data-part="window-close"
        aria-label={t('app.titlebar.close')}
        title={t('app.titlebar.close')}
        style={noDrag}
        className={CLOSE_CLASS}
        onClick={() => {
          void controls.close()
        }}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
