import { Hero } from '../components/Hero.js'
import { useI18n } from '../i18n/index.js'
import { useDocumentTitle } from '../lib/router.js'
import { ClaimsSection } from './home/ClaimsSection.js'
import { CommunitySection } from './home/CommunitySection.js'
import { FaqSection } from './home/FaqSection.js'
import { FeatureGrid } from './home/FeatureGrid.js'
import { OpenSourceBand } from './home/OpenSourceBand.js'

/** The home page (specs/website「首页 v3」R41–R44, R13): the first screen with
 * one workflow shot, the feature grid, two claim bands, the open-source band,
 * the FAQ and the community call — regular sections top to bottom, nothing
 * pinned, no scroll-driven behaviour. */
export function HomePage() {
  const { t } = useI18n()
  useDocumentTitle(t('page.title.home'), { home: true })
  return (
    <>
      <Hero />
      <FeatureGrid />
      <ClaimsSection />
      <OpenSourceBand />
      <FaqSection />
      <CommunitySection />
    </>
  )
}
