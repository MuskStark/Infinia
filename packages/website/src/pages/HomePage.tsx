import { Hero } from '../components/Hero.js'
import { useI18n } from '../i18n/index.js'
import { useDocumentTitle } from '../lib/router.js'
import { ClaimsSection } from './home/ClaimsSection.js'
import { CommunitySection } from './home/CommunitySection.js'
import { FaqSection } from './home/FaqSection.js'
import { FeatureGrid } from './home/FeatureGrid.js'
import { FlowsBand } from './home/FlowsBand.js'
import { OpenSourceBand } from './home/OpenSourceBand.js'

/** The home page (specs/website「首页 v4」R48–R55, R13): the first screen is
 * the code-drawn workflow canvas (R49), then the feature rows (R50), the
 * claims index (R51), the flows band (R51), the open-source band, the FAQ
 * and the community call — regular sections top to bottom, nothing pinned,
 * no scroll-driven behaviour. */
export function HomePage() {
  const { t } = useI18n()
  useDocumentTitle(t('page.title.home'), { home: true })
  return (
    <>
      <Hero />
      <FeatureGrid />
      <ClaimsSection />
      <FlowsBand />
      <OpenSourceBand />
      <FaqSection />
      <CommunitySection />
    </>
  )
}
