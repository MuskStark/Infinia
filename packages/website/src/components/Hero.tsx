import { ArrowUpRight, Download, MessagesSquare, Settings2, Store, Wrench, Workflow } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { useI18n } from '../i18n/index.js'
import { Link } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { type ResolvedTheme, useTheme } from '../lib/theme.js'

/*
 * The first screen (specs/website R7): the headline with three underlined
 * keywords, Cherry's neutral primary button, a row of text links, and the
 * product window with a floating segmented tab bar. The bar picks which of
 * the five real-app screenshots is shown; a switch cross-fades in 200ms.
 */

export const HERO_SCENES = ['chat', 'settings', 'tools', 'workflows', 'store'] as const
export type HeroScene = (typeof HERO_SCENES)[number]

const SCENE_ICONS: Record<HeroScene, typeof Settings2> = {
  chat: MessagesSquare,
  settings: Settings2,
  tools: Wrench,
  workflows: Workflow,
  store: Store,
}

const SCENE_LABELS: Record<HeroScene, 'hero.tab.chat' | 'hero.tab.settings' | 'hero.tab.tools' | 'hero.tab.workflows' | 'hero.tab.store'> = {
  chat: 'hero.tab.chat',
  settings: 'hero.tab.settings',
  tools: 'hero.tab.tools',
  workflows: 'hero.tab.workflows',
  store: 'hero.tab.store',
}

/** `/shots/<scene>-<light|dark>.jpg` (R8). */
export function shotUrl(scene: HeroScene, theme: ResolvedTheme): string {
  return `/shots/${scene}-${theme}.jpg`
}

const FADE_MS = 200

interface ShotProps {
  src: string
  alt: string
  className: string
  /** The shot being faded out: decorative while it lasts. */
  outgoing?: boolean
}

/**
 * One app screenshot. A shot that fails to load (not shipped, or a broken
 * file) leaves the empty frame — never the browser's broken-image glyph and
 * alt text. The state follows `src` through the caller's key, so the next
 * scene loads on its own.
 */
function Shot({ src, alt, className, outgoing = false }: ShotProps): ReactNode {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <img
      src={src}
      alt={outgoing ? '' : alt}
      aria-hidden={outgoing || undefined}
      className={className}
      onError={() => setFailed(true)}
    />
  )
}

export function Hero() {
  const { t } = useI18n()
  const { config } = useSite()
  const { resolved } = useTheme()
  const [scene, setScene] = useState<HeroScene>('chat')
  // The shot being replaced stays underneath and fades out while the new one fades in.
  const [outgoing, setOutgoing] = useState<string | null>(null)

  useEffect(() => {
    if (outgoing === null) return
    const timer = window.setTimeout(() => setOutgoing(null), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [outgoing])

  const selectScene = (next: HeroScene): void => {
    if (next === scene) return
    setOutgoing(shotUrl(scene, resolved))
    setScene(next)
  }

  const release = config.release
  const keywords = [t('hero.keyword.chat'), t('hero.keyword.skills'), t('hero.keyword.workflow')]

  return (
    <section className="pt-[72px]">
      <div className="site-container flex flex-col items-center pb-12 text-center hero-enter">
        <div className="pt-[128px]">
          <h1 className="text-balance text-[40px] font-semibold leading-none tracking-[-0.025em] text-[color:var(--text)] md:text-[60px]">
            {/* Both halves stay whole: a narrow screen breaks only at the space between them. */}
            <span className="whitespace-nowrap">{t('hero.title')}</span>{' '}
            <span className="whitespace-nowrap">{t('hero.titleTail')}</span>
          </h1>
          <p className="mt-6 text-base leading-6 text-[color:var(--text-2)] md:text-[18px] md:leading-7">
            {keywords.map((keyword, index) => (
              <span key={keyword}>
                {index > 0 && <span aria-hidden>{' · '}</span>}
                <span data-part="hero-key" className="border-b-2 border-[color:var(--accent)]">
                  {keyword}
                </span>
              </span>
            ))}
            {t('hero.subtitleTrail')}
          </p>
        </div>

        <Link
          to="/download"
          data-part="hero-cta"
          className="mt-8 flex h-12 items-center gap-2 rounded-2xl bg-[color:var(--text)] px-8 text-base font-medium text-[color:var(--bg)] shadow-[var(--shadow-md)] transition-colors hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]"
        >
          <Download size={18} aria-hidden />
          {t('hero.download')}
          {release !== null && <span className="text-sm opacity-70">{' · '}{t('hero.version', { version: release.version })}</span>}
        </Link>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm text-[color:var(--text-2)]">
          {config.docsUrl !== null && (
            <a href={config.docsUrl} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[color:var(--text)]">
              {t('hero.docs')}
            </a>
          )}
          {config.docsUrl !== null && <span aria-hidden>{'|'}</span>}
          <Link to="/store" className="transition-colors hover:text-[color:var(--text)]">
            {t('hero.store')}
          </Link>
          {config.repositoryUrl !== null && (
            <>
              <span aria-hidden>{'|'}</span>
              <a href={config.repositoryUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 transition-colors hover:text-[color:var(--text)]">
                {t('hero.source')}
                <ArrowUpRight size={14} aria-hidden />
              </a>
            </>
          )}
        </div>
      </div>

      <div className="site-container pb-16">
        <div className="relative mx-auto max-w-[1118px]">
          <div role="tablist" aria-label={t('hero.tabLabel')} className="absolute left-1/2 top-0 z-10 flex -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-md)]">
            {HERO_SCENES.map((option) => {
              const Icon = SCENE_ICONS[option]
              const active = option === scene
              return (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={t(SCENE_LABELS[option])}
                  onClick={() => selectScene(option)}
                  className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-[10px] px-4 text-sm font-medium transition-colors ${
                    active ? 'bg-[color:var(--bg-muted)] text-[color:var(--text)]' : 'text-[color:var(--text-2)] hover:text-[color:var(--text)]'
                  }`}
                >
                  <Icon size={16} aria-hidden />
                  {/* Below 640px five labelled tabs cannot fit the width: the glyphs alone pick the scene. */}
                  <span className="hidden sm:inline">{t(SCENE_LABELS[option])}</span>
                </button>
              )
            })}
          </div>

          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-[color:var(--border)] bg-[color:var(--bg-subtle)] shadow-[var(--shadow-md)]">
            <Shot
              key={`${scene}-${resolved}`}
              src={shotUrl(scene, resolved)}
              alt={t(SCENE_LABELS[scene])}
              className="h-full w-full object-cover object-top shot-in"
            />
            {outgoing !== null && (
              <Shot key={outgoing} src={outgoing} alt="" outgoing className="absolute inset-0 h-full w-full object-cover object-top shot-out" />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
