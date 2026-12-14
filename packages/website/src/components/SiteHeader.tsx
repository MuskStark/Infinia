import { Download, Menu, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useI18n } from '../i18n/index.js'
import { Link, useRoute } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { LanguageSwitch, ThemeSwitch } from './SiteSwitches.js'

/*
 * The fixed header (specs/website R4): logo and product name on the left,
 * the four primary links in the middle, the language and theme controls, the
 * account entry and the download button on the right. Below 768px the middle
 * collapses into a menu button that opens a full-width panel.
 */

const LINK_CLASS = 'flex h-9 items-center rounded-lg px-3 text-[15px] font-medium transition-colors'
const IDLE_CLASS = 'text-[color:var(--text-2)] hover:text-[color:var(--text)]'
const ACTIVE_CLASS = 'text-[color:var(--accent)]'

export function SiteHeader() {
  const { t } = useI18n()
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
    <header className="site-header fixed inset-x-0 top-0 z-50 h-[72px] backdrop-blur-[12px]">
      <div className="mx-auto flex h-full max-w-[1552px] items-center justify-between gap-4 px-4">
        {/* Cherry's header keeps the links right after the brand, not centred. */}
        <div className="flex min-w-0 items-center gap-8">
          <Link to="/" className="flex shrink-0 items-center gap-2" aria-label={t('site.name')}>
            <img src="/infinia-logo.svg" alt="" className="h-6 w-6" />
            <span className="text-[18px] font-semibold text-[color:var(--text)]">{t('site.name')}</span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label={t('site.name')}>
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
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <LanguageSwitch />
          <ThemeSwitch className="hidden sm:flex" />
          {account === null ? (
            <Link
              to="/auth/sign-in"
              className={`hidden h-9 items-center px-3 text-[15px] font-medium sm:flex ${IDLE_CLASS}`}
            >
              {t('nav.signIn')}
            </Link>
          ) : (
            <Link
              to="/account"
              aria-label={t('nav.account')}
              className="hidden h-8 w-8 overflow-hidden rounded-full border border-[color:var(--border)] sm:block"
            >
              {account.avatarUrl === null ? (
                <span className="flex h-full w-full items-center justify-center bg-[color:var(--accent-soft)] text-sm font-semibold text-[color:var(--accent)]">
                  {account.displayName.slice(0, 1).toUpperCase()}
                </span>
              ) : (
                <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" />
              )}
            </Link>
          )}
          <Link
            to="/download"
            className="flex h-9 items-center gap-1.5 rounded-xl bg-[color:var(--accent)] px-3 text-sm font-medium text-[color:var(--text-on-accent)] transition-colors hover:bg-[color:var(--accent-line)]"
          >
            <Download size={16} aria-hidden />
            {t('nav.download')}
          </Link>
          <button
            type="button"
            aria-label={open ? t('nav.closeMenu') : t('nav.menu')}
            aria-expanded={open}
            onClick={() => setOpen(value => !value)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] md:hidden"
          >
            {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-[color:var(--border)] bg-[color:var(--bg)] md:hidden">
          <nav className="site-container flex flex-col gap-1 py-3" aria-label={t('nav.menu')}>
            {links.map(link => (
              <Link key={link.to} to={link.to} className={`${LINK_CLASS} ${link.active ? ACTIVE_CLASS : IDLE_CLASS}`}>
                {link.label}
              </Link>
            ))}
            {docs !== null && (
              <a href={docs} target="_blank" rel="noopener noreferrer" className={`${LINK_CLASS} ${IDLE_CLASS}`}>
                {t('nav.docs')}
              </a>
            )}
            {account === null && (
              <Link to="/auth/sign-in" className={`${LINK_CLASS} ${IDLE_CLASS}`}>
                {t('nav.signIn')}
              </Link>
            )}
          </nav>
        </div>
      )}
    </header>
  )
}
