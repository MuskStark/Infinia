import { Mail } from 'lucide-react'
import type { ReactNode } from 'react'

import { useI18n } from '../i18n/index.js'
import { Link } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { InkMark } from './InkMark.js'
import { LanguageSwitch, ThemeSwitch } from './SiteSwitches.js'

/*
 * The footer in the v4 shape (specs/website R53's reference, R5's content and
 * link rules): the ink-line brand with its one-line tagline, two link groups
 * — product, and resources (the contact addresses fold in so no configured
 * link is lost) — and the legal row with the two documents and the two
 * controls. A link whose configured address is null is not rendered, and
 * neither is a group left without a single link: an untitled deployment must
 * not show empty headings. No accent anywhere (R47).
 */

const GROUP_TITLE_CLASS = 'mb-3 text-[13px] font-medium leading-5 text-[color:var(--text-3)]'
const GROUP_LINK_CLASS =
  'flex items-center py-[5px] text-sm leading-5 text-[color:var(--text-2)] transition-colors hover:text-[color:var(--text)]'

/** A link of the site itself (router link) or a configured external address. */
type FooterLink =
  | { readonly to: string; readonly label: string }
  | { readonly href: string; readonly label: string; readonly mail?: boolean }

function LinkGroup({ title, links }: { title: string; links: readonly FooterLink[] }): ReactNode {
  if (links.length === 0) return null
  return (
    <div>
      <h4 className={GROUP_TITLE_CLASS}>{title}</h4>
      {links.map((link) =>
        'to' in link ? (
          <Link key={link.label} to={link.to} className={GROUP_LINK_CLASS}>
            {link.label}
          </Link>
        ) : (
          <a
            key={link.label}
            href={link.href}
            {...(link.mail === true ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
            className={GROUP_LINK_CLASS}
          >
            {link.mail === true && <Mail size={14} aria-hidden />}
            <span className={link.mail === true ? 'ml-1.5' : undefined}>{link.label}</span>
          </a>
        ),
      )}
    </div>
  )
}

export function SiteFooter() {
  const { t } = useI18n()
  const { config } = useSite()
  const year = new Date().getFullYear()
  const repository = config.repositoryUrl?.replace(/\/+$/, '') ?? null

  const resourceLinks: FooterLink[] = [
    ...(config.docsUrl !== null ? [{ href: config.docsUrl, label: t('footer.docs') }] : []),
    ...(repository !== null
      ? [
          { href: repository, label: t('footer.source') },
          { href: `${repository}/issues`, label: t('footer.issues') },
        ]
      : []),
    ...(config.supportEmail !== null ? [{ href: `mailto:${config.supportEmail}`, label: t('footer.support'), mail: true }] : []),
    ...(config.businessEmail !== null ? [{ href: `mailto:${config.businessEmail}`, label: t('footer.business'), mail: true }] : []),
  ]

  return (
    <footer className="border-t border-[color:var(--border)]">
      <div className="site-container">
        <div className="grid grid-cols-1 gap-8 py-12 min-[820px]:grid-cols-[minmax(0,5fr)_1fr_1fr] min-[820px]:gap-12">
          <div>
            <Link to="/" className="flex items-center gap-2 text-[color:var(--text)]" aria-label={t('site.name')}>
              <InkMark className="h-[22px] w-[22px]" />
              <span className="text-[17px] font-semibold">{t('site.name')}</span>
            </Link>
            <p className="mt-3 max-w-[36em] text-[13.5px] leading-[1.6] text-[color:var(--text-2)]">{t('footer.tagline')}</p>
          </div>

          <LinkGroup
            title={t('footer.product')}
            links={[
              { to: '/download', label: t('footer.download') },
              { to: '/store', label: t('footer.store') },
              { to: '/account', label: t('footer.account') },
            ]}
          />
          <LinkGroup title={t('footer.resources')} links={resourceLinks} />
        </div>

        <div className="border-t border-[color:var(--border)]">
          <div className="flex flex-col items-start gap-3 py-5 text-[12.5px] text-[color:var(--text-3)] sm:flex-row sm:items-center sm:justify-between">
            <span>{t('footer.copyright', { year })}</span>
            <div className="flex flex-wrap items-center gap-4">
              <Link to="/legal/terms" className="transition-colors hover:text-[color:var(--text-2)]">
                {t('footer.terms')}
              </Link>
              <Link to="/legal/privacy" className="transition-colors hover:text-[color:var(--text-2)]">
                {t('footer.privacy')}
              </Link>
              <LanguageSwitch />
              <ThemeSwitch />
            </div>
          </div>
        </div>
      </div>
    </footer>
  )
}
