import { Download, Menu, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { LANGUAGES, useI18n } from '../i18n/index.js'
import { Link, useRoute } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { InkMark } from './InkMark.js'
import { LANGUAGE_LABELS, LanguageSwitch, ThemeSwitch } from './SiteSwitches.js'

/*
 * The sticky header (specs/website R53): the ink-line brand on the left with
 * the primary links beside it, and on the right — in order — the menu
 * button, the theme control, the language switch, the account entry and the
 * ink download button. The chrome keeps no accent: current page, hover and
 * focus paint from the ramp and --focus (R47, R28). Below 720px the links
 * and the language control fold into the menu button's panel under the 64px
 * bar — the row keeps only menu, theme and download, which even the widest
 * labels fit inside 390px (R55, E38).
 */

const LINK_CLASS =
  'flex items-center whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[14px] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const IDLE_CLASS = 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]'
const ACTIVE_CLASS = 'text-[color:var(--text)]'

const FOCUS_CLASS = 'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function SiteHeader() {
  const { t, language, changeLanguage } = useI18n()
  const { config, account } = useSite()
  const { path } = useRoute()
  const [open, setOpen] = useState(false)

  // A navigation closes the mobile panel.
  useEffect(() => setOpen(false), [path])

  const links = [
    { to: '/', label: t('nav.home'), active: path === '/' },
    { to: '/download', label: t('nav.download'), active: path === '/download' },
    { to: '/store', label: t('nav.store'), active: path.startsWith('/store') },
  ]
  const docs = config.docsUrl

  return (
    <header className={`site-header${open ? ' nav-open' : ''}`}>
      <div className="site-container flex h-16 items-center gap-3 min-[720px]:gap-8">
        <Link
          to="/"
          className={`flex shrink-0 items-center gap-2 text-[color:var(--text)] ${FOCUS_CLASS}`}
          aria-label={t('site.name')}
        >
          <InkMark className="h-[22px] w-[22px]" />
          <span className="text-[17px] font-semibold">{t('site.name')}</span>
        </Link>

        <nav className="site-nav" aria-label={t('site.name')}>
          {links.map(link => (
            <Link
              key={link.to}
              to={link.to}
              aria-current={link.active ? 'page' : undefined}
              className={`${LINK_CLASS} ${link.active ? ACTIVE_CLASS : IDLE_CLASS}`}
            >
              {link.label}
            </Link>
          ))}
          {docs !== null && (
            <a href={docs} target="_blank" rel="noopener noreferrer" className={`${LINK_CLASS} ${IDLE_CLASS}`}>
              {t('nav.docs')}
            </a>
          )}
          {account !== null && (
            <Link to="/account" className={`${LINK_CLASS} ${IDLE_CLASS} min-[720px]:hidden`}>
              {t('nav.account')}
            </Link>
          )}
          {account === null && (
            <Link to="/auth/sign-in" className={`${LINK_CLASS} ${IDLE_CLASS} min-[720px]:hidden`}>
              {t('nav.signIn')}
            </Link>
          )}
          {/* The language control of the panel: below 720px the header row
              keeps only menu, theme and download (R53, E38's 390px budget). */}
          <div className="mt-2 flex items-center gap-1 border-t border-[color:var(--border)] px-1 pt-2 min-[720px]:hidden">
            {LANGUAGES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === language}
                onClick={() => changeLanguage(option)}
                className={`${LINK_CLASS} ${option === language ? ACTIVE_CLASS : IDLE_CLASS}`}
              >
                {t(LANGUAGE_LABELS[option])}
              </button>
            ))}
          </div>
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={open ? t('nav.closeMenu') : t('nav.menu')}
            aria-expanded={open}
            onClick={() => setOpen(value => !value)}
            className={`site-menu-btn h-[34px] w-[34px] items-center justify-center rounded-lg text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ${FOCUS_CLASS}`}
          >
            {open ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
          </button>
          <ThemeSwitch variant="compact" />
          <LanguageSwitch compact className="max-[719.98px]:hidden" />
          {account === null ? (
            <Link
              to="/auth/sign-in"
              className={`hidden h-[34px] items-center px-2 text-sm text-[color:var(--text-2)] transition-colors hover:text-[color:var(--text)] min-[720px]:flex ${FOCUS_CLASS}`}
            >
              {t('nav.signIn')}
            </Link>
          ) : (
            <Link
              to="/account"
              aria-label={t('nav.account')}
              className={`hidden h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[color:var(--border)] min-[720px]:block ${FOCUS_CLASS}`}
            >
              {account.avatarUrl === null ? (
                <span className="flex h-full w-full items-center justify-center bg-[color:var(--bg-muted)] text-sm font-semibold text-[color:var(--text)]">
                  {account.displayName.slice(0, 1).toUpperCase()}
                </span>
              ) : (
                <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" />
              )}
            </Link>
          )}
          <Link
            to="/download"
            className={`flex h-[34px] items-center gap-1.5 rounded-lg bg-[color:var(--text)] px-2.5 text-[13px] font-medium text-[color:var(--bg)] transition-[opacity] duration-150 hover:opacity-[0.88] active:scale-[0.98] min-[720px]:px-3.5 ${FOCUS_CLASS}`}
          >
            <Download size={16} aria-hidden />
            {t('nav.download')}
          </Link>
        </div>
      </div>
    </header>
  )
}
