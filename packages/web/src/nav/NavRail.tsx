/*
 * Icon navigation rail (card F1.1; card U4 compacted it to the Cherry
 * reference; card U13 rebuilt the band to the user's four destinations and
 * the top alignment — specs/web R105 supersedes R81's ordering; card U14 /
 * R106 removes the fold handle: the rail has no collapse any more). The
 * 50px width is Cherry Studio's SIDEBAR_ICON_WIDTH. R126 ① (card R9.2,
 * Cherry `AppShell.tsx`): the rail runs the window's full height inside the
 * shell's left column with no right border and no background of its own —
 * it inherits the sidebar colour; the 44px row ABOVE it is the rail top
 * row, owned by `nav/RailTop.tsx` (R126 ②), not by the rail. The avatar is
 * the rail's on every host: on a macOS desktop with a leading traffic-light
 * reserve it is the FIRST item of the bottom group (R122 ③, Cherry's
 * `showUserInFooter = isMac && !isFullscreen`); browser, Windows/Linux and
 * macOS fullscreen keep it in the top row (R126 ②). R135 (card R10.24):
 * both landing points render the shared `nav/AccountAvatar` (link to
 * /settings/profile + account hover card). Main destinations:
 * chat (「工作」), workflows ("Flow"), the reserved Agent placeholder
 * (rendered not wired, disabled, tooltip 即将推出), the store (「插件」) and
 * the tools page (「工具」, R124, card U21).
 * Bottom: help, the theme quick switch, the F1.6 notification bell and the
 * settings gear, with the footer avatar (macOS reserve only) LAST in the
 * group (card U-A, Cherry's SidebarFooter order). 定时任务 is not in the
 * rail any more (R105): the page is reached from the workflows header and
 * the command palette. Card U-A (Cherry `ShellNavigation.css`): entries are
 * 36px circles with 18px glyphs, and the current destination wears a
 * NEUTRAL surface (--bg-muted fill, --text foreground) — the honey accent
 * stays for list rows elsewhere, not for the rail; no color literal here.
 *
 * Every real destination is a TanStack Router link, keyboard-reachable by
 * default focus order, activated with Enter or Space, and marked with
 * aria-current="page" when it owns the URL (settings owns every
 * /settings/:section). The Agent entry has no feature behind it (R105): it
 * renders disabled and never navigates.
 */
import { Link, useRouterState } from '@tanstack/react-router'
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDesktopChrome } from '../desktop/desktopChrome.js'
import { updateAvailableOf, useUpdatePush } from '../desktop/updatePush.js'
import { NotificationBellGate } from '../notifications/index.js'
import { applyTheme, resolvedThemeOf, setResolvedTheme, useThemeStore } from '../state/theme.js'
import { AccountAvatar } from './AccountAvatar.js'
import { NAV_ICONS } from './icons.js'
import { NAV_ITEMS, type NavItemData } from './items.js'

// R126 ①: no border-r, no background — the rail body inherits the shell's
// sidebar colour; flex-1 stretches it below the rail top row to the bottom.
const RAIL_LAYOUT = 'flex w-[50px] min-h-0 flex-1 shrink-0 flex-col items-center gap-1 py-2'

/**
 * Shared rail-entry anatomy: also the rail top row avatar's shape (R126 ②).
 * Card U-A (Cherry `SidebarList.tsx` `shell-navigation-item`): 36px circles
 * (`h-9 w-9 rounded-full`) with 18px glyphs — was 32px / radius 10 / 16px.
 */
export const ITEM_SHAPE =
  'relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 p-0 transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[18px] [&_svg]:w-[18px]'

/**
 * Card U-A (Cherry `ShellNavigation.css` `[data-active='true']`): the current
 * item wears a NEUTRAL surface — `--bg-muted` fill, `--text` foreground — not
 * the honey accent pair. Hovering stays on the idle tone below; the honey
 * accent remains for list rows elsewhere, never for the rail.
 */
const ITEM_TONE_CURRENT = 'bg-[color:var(--bg-muted)] text-[color:var(--text)]'
export const ITEM_TONE_IDLE = 'bg-transparent text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'
/** Rendered-not-wired placeholder tone: dimmed, never interactive (R105). */
const ITEM_TONE_DISABLED =
  'bg-transparent text-[color:var(--text-3)] opacity-50 cursor-default'

/** Rail table entries that render in the rail (R105's inRail flag). */
const RAIL_ITEMS = (group: NavItemData['group']): NavItemData[] =>
  NAV_ITEMS.filter((item) => item.group === group && item.inRail !== false)

/**
 * Quick light/dark switch (§9.4 walkthrough fix 4 / F4.7): shows the moon
 * while light is active and the sun while dark is; a system setting is
 * resolved first so the flip always lands on a concrete theme. Flipping the
 * theme needs no destinations visible.
 */
function ThemeToggleButton(): ReactNode {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const resolved = resolvedThemeOf(theme)
  const label = resolved === 'dark' ? t('app.nav.theme.toLight') : t('app.nav.theme.toDark')
  const Icon = resolved === 'dark' ? NAV_ICONS.sun : NAV_ICONS.moon
  return (
    <button
      type="button"
      data-part="theme-toggle"
      title={label}
      aria-label={label}
      onClick={() => setResolvedTheme(resolved === 'dark' ? 'light' : 'dark')}
      className={[ITEM_SHAPE, ITEM_TONE_IDLE].join(' ')}
    >
      <Icon />
    </button>
  )
}

function isCurrent(item: NavItemData, pathname: string): boolean {
  if (item.to === null) return false
  if (item.match === 'exact') return pathname === item.to
  // The item's own address counts too: the 「工作流」 entry (`/flow`) resolves
  // to a `/workflows/…` route but is itself where the user landed (R40).
  const base = item.matchBase ?? item.to
  return pathname === item.to || pathname === base || pathname.startsWith(`${base}/`)
}

/** Links answer Enter natively; Space is added so both keys activate. */
function activateOnEnterOrSpace(event: KeyboardEvent<HTMLAnchorElement>): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.currentTarget.click()
}

export function NavRail() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // F7.3: the settings icon carries the red dot while a desktop update push
  // reports a downloadable/ready update. (R106, card U14: no collapse state
  // and no expand handles any more — the rail has exactly one form.)
  const updateAvailable = updateAvailableOf(useUpdatePush())
  // R122 ③ (Cherry `showUserInFooter`): on a macOS desktop with a leading
  // traffic-light reserve the avatar rides the bottom group — last in it
  // (card U-A, Cherry's SidebarFooter user-after-actions order).
  const { avatarInRailFooter } = useDesktopChrome()

  const renderNavItem = (item: NavItemData): ReactNode => {
    const name = t(item.labelKey)
    const Icon = NAV_ICONS[item.icon]
    const current = isCurrent(item, pathname)
    // R105: no route behind the entry (the reserved Agent slot) — rendered
    // 1:1, disabled, tooltip 即将推出, never wired to invented behaviour.
    if (item.to === null) {
      return (
        <button
          key={item.id}
          type="button"
          title={t('app.nav.comingSoon')}
          aria-label={t('app.nav.comingSoon')}
          aria-disabled="true"
          disabled
          className={[ITEM_SHAPE, ITEM_TONE_DISABLED].join(' ')}
        >
          <Icon />
        </button>
      )
    }
    const className = [ITEM_SHAPE, current ? ITEM_TONE_CURRENT : ITEM_TONE_IDLE].join(' ')
    return (
      <Link
        key={item.id}
        to={item.to}
        title={name}
        aria-label={name}
        aria-current={current ? 'page' : undefined}
        activeOptions={{ exact: true }}
        className={className}
        onKeyDown={activateOnEnterOrSpace}
      >
        <Icon />
        {item.id === 'settings' && updateAvailable ? (
          <span
            data-part="update-dot"
            role="img"
            aria-label={t('app.nav.updateAvailable')}
            className="absolute right-[5px] top-[5px] h-2 w-2 rounded-full bg-[color:var(--danger)]"
          />
        ) : null}
      </Link>
    )
  }

  return (
    <nav aria-label={t('app.nav.label')} className={RAIL_LAYOUT}>
      {/* R106 band order (U14, superseding R105's leading fold handle): the
          four main entries first; bottom group 帮助 → theme → bell →
          settings → avatar (card U-A: the avatar closes the group, Cherry's
          `SidebarFooter.tsx` renders the user button after the actions). */}
      {RAIL_ITEMS('main').map(renderNavItem)}
      <div data-part="rail-bottom" className="mt-auto flex flex-col items-center gap-1">
        {/* 帮助 → theme → bell → settings keep their relative order; with a
            leading macOS reserve the AccountAvatar (R135, card R10.24) comes
            LAST — after settings (card U-A). */}
        {RAIL_ITEMS('bottom').filter((item) => item.id !== 'settings').map(renderNavItem)}
        <ThemeToggleButton />
        <NotificationBellGate />
        {NAV_ITEMS.filter((item) => item.id === 'settings').map(renderNavItem)}
        {avatarInRailFooter ? <AccountAvatar dataPart="rail-avatar" /> : null}
      </div>
    </nav>
  )
}
