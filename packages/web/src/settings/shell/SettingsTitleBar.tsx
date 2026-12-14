/*
 * Settings window title bar (card U1, specs/web/SPEC.md R71; card U5 / R100
 * made it the window's top row): the grey 「← 返回」 button on the left (our
 * equivalent of Cherry's back-to-main-window control: 返回 navigates home to
 * the main window) and the self-drawn minimize/maximize/close keys on the
 * right. The window keys render only where the host actually has the
 * frameless desktop chrome (Windows/Linux); the browser and macOS render
 * nothing there, like the shell's own WindowControls. Cherry's sub-window
 * pin control has no counterpart here and is not rendered. R126 ⑤ (card
 * R9.4): the row is the window's first row at the shared --tabbar-h height
 * (44px, was the 37.5px slim row) with no bottom rule and no own
 * background — the rounded settings-panel below it carries the surface.
 * As the window's top row it inherits the main tab band's corner rules
 * (R26): on a macOS desktop the leading edge pads past the traffic lights
 * with the same env() inset and a drag block over the empty corner; the
 * browser and Windows/Linux keep the plain layout. Card U20 (E230): inside
 * the reserve the 返回 button starts at the inset edge — no negative margin
 * pulls it into the traffic-light zone.
 */
import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { returnPath } from '../../app/returnPath.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { tabStripDragStyle, useDesktopChrome } from '../../desktop/desktopChrome.js'

const CONTROL_CLASS =
  'grid h-[var(--tabbar-h)] w-11 cursor-pointer place-items-center border-0 bg-transparent p-0 ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[14px] [&_svg]:w-[14px]'

const CLOSE_CLASS = CONTROL_CLASS + ' hover:!bg-[color:var(--danger)] hover:!text-[color:var(--bg)]'

// U20 (specs/web R26/R100, E230): inside the traffic-light reserve the 返回
// button must start AT the inset edge — like the main band's avatar slot —
// so nothing of it sits in the 80px zone; the plain browser bar keeps the
// optical -ml-1 against the bar's own 8px padding.
const BACK_CLASS =
  'flex h-7 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-muted)] ' +
  'hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  '[&_svg]:h-[14px] [&_svg]:w-[14px]'
const BACK_CLASS_OPTICAL = BACK_CLASS + ' -ml-1'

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

function BackArrowIcon(): ReactNode {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M9.5 3.5 5 8l4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** The three window keys; mounted only on frameless Windows/Linux desktops. */
function WindowKeys(): ReactNode {
  const { t } = useTranslation()
  const platform = useOptionalPlatform()
  const { desktop, macLike } = useDesktopChrome()
  if (!desktop || macLike || platform === null) return null
  const controls = platform.windowControls()
  return (
    <div data-part="settings-window-controls" className="flex shrink-0 items-center">
      <button
        type="button"
        data-part="settings-window-minimize"
        aria-label={t('app.titlebar.minimize')}
        title={t('app.titlebar.minimize')}
        className={CONTROL_CLASS}
        onClick={() => {
          void controls.minimize()
        }}
      >
        <MinIcon />
      </button>
      <button
        type="button"
        data-part="settings-window-maximize"
        aria-label={t('app.titlebar.maximize')}
        title={t('app.titlebar.maximize')}
        className={CONTROL_CLASS}
        onClick={() => {
          void controls.maximize()
        }}
      >
        <MaxIcon />
      </button>
      <button
        type="button"
        data-part="settings-window-close"
        aria-label={t('app.titlebar.close')}
        title={t('app.titlebar.close')}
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

export function SettingsTitleBar(): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // R26 corner reserve, now that this bar tops the window: macOS pads past
  // the traffic lights (same env() inset as the tab band) and keeps an
  // inert drag block over the empty corner; other hosts render the plain bar.
  const { tabStripInsets } = useDesktopChrome()
  const leadingInset = tabStripInsets.leading
  return (
    <header
      data-part="settings-titlebar"
      className="relative flex h-[var(--tabbar-h)] shrink-0 items-center justify-between pl-2 pr-0.5"
      style={{ paddingLeft: leadingInset ?? undefined }}
    >
      {leadingInset !== null && (
        <div
          aria-hidden="true"
          data-part="settings-titlebar-drag-region"
          className="pointer-events-none absolute left-0 top-0 h-full"
          style={tabStripDragStyle(leadingInset)}
        />
      )}
      <button
        type="button"
        data-part="settings-back"
        aria-label={t('app.settings.back')}
        title={t('app.settings.back')}
        className={leadingInset !== null ? BACK_CLASS : BACK_CLASS_OPTICAL}
        onClick={() => {
          // R104: back to the page the user was on before the settings —
          // a session, a workflow — when the main shell recorded one; a
          // settings window with no such record (its own history) goes home.
          const back = returnPath()
          if (back === null) void navigate({ to: '/' })
          else void navigate({ href: back })
        }}
      >
        <BackArrowIcon />
        {t('app.settings.back')}
      </button>
      <WindowKeys />
    </header>
  )
}
