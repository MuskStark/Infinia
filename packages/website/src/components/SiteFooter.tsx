import { Github, Mail } from 'lucide-react'
import type { ReactNode } from 'react'

import { useI18n } from '../i18n/index.js'
import { Link } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { LanguageSwitch, ThemeSwitch } from './SiteSwitches.js'

/*
 * The footer (specs/website R5): a 12-column grid — brand column on the
 * left, three link groups after it — over a bottom bar with the copyright
 * and the legal links and controls. A link whose configured address is null
 * is not rendered, and neither is a group left without a single link: an
 * untitled deployment must not show empty headings.
 */

const GROUP_TITLE_CLASS = 'mb-2 text-sm font-semibold leading-5 text-[color:var(--text)]'
const GROUP_LINK_CLASS =
  'flex h-9 items-center text-sm leading-5 text-[color:var(--text-2)] transition-colors hover:text-[color:var(--text)]'

/** A link of the site itself (router link) or a configured external address. */
type FooterLink =
  | { readonly to: string; readonly label: string }
  | { readonly href: string; readonly label: string; readonly mail?: boolean }

function LinkGroup({ title, links, className }: { title: string; links: readonly FooterLink[]; className: string }): ReactNode {
  if (links.length === 0) return null
  return (
    <div className={className}>
      <h3 className={GROUP_TITLE_CLASS}>{title}</h3>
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
  ]
  const contactLinks: FooterLink[] = [
    ...(config.supportEmail !== null ? [{ href: `mailto:${config.supportEmail}`, label: t('footer.support'), mail: true }] : []),
    ...(config.businessEmail !== null ? [{ href: `mailto:${config.businessEmail}`, label: t('footer.business'), mail: true }] : []),
  ]

  return (
    <footer className="border-t border-[color:var(--border)]">
      <div className="site-container grid grid-cols-2 gap-x-10 gap-y-8 py-12 md:grid-cols-12">
        <div className="col-span-2 md:col-span-4">
          <Link to="/" className="flex items-center gap-2" aria-label={t('site.name')}>
            <img src="/infinia-logo.svg" alt="" className="h-6 w-6" />
            <span className="text-[18px] font-semibold text-[color:var(--text)]">{t('site.name')}</span>
          </Link>
          <p className="mt-4 max-w-sm text-sm leading-[1.6] text-[color:var(--text-2)]">{t('footer.tagline')}</p>
          {repository !== null && (
            <div className="mt-4 flex items-center gap-2">
              <a
                href={repository}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('nav.github')}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[color:var(--border)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
              >
                <Github size={16} aria-hidden />
              </a>
            </div>
          )}
        </div>

        <LinkGroup
          title={t('footer.product')}
          className="md:col-span-2"
          links={[
            { to: '/download', label: t('footer.download') },
            { to: '/store', label: t('footer.store') },
            { to: '/account', label: t('footer.account') },
          ]}
        />
        <LinkGroup title={t('footer.resources')} className="col-span-2 md:col-span-3" links={resourceLinks} />
        <LinkGroup title={t('footer.contact')} className="md:col-span-3" links={contactLinks} />
      </div>

      <div className="border-t border-[color:var(--border)]">
        <div className="site-container flex flex-col items-center justify-between gap-3 py-4 text-[13px] text-[color:var(--text-3)] sm:flex-row">
          <span>{t('footer.copyright', { year })}</span>
          <div className="flex items-center gap-4">
            <Link to="/legal/terms" className="transition-colors hover:text-[color:var(--text)]">
              {t('footer.terms')}
            </Link>
            <Link to="/legal/privacy" className="transition-colors hover:text-[color:var(--text)]">
              {t('footer.privacy')}
            </Link>
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
        </div>
      </div>
    </footer>
  )
}
