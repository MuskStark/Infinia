import { Hero } from '../components/Hero.js'
import { useI18n } from '../i18n/index.js'
import { useDocumentTitle } from '../lib/router.js'
import { CommunitySection } from './home/CommunitySection.js'
import { FaqSection } from './home/FaqSection.js'
import { FeaturesSection } from './home/FeaturesSection.js'
import { OpenSourceBand } from './home/OpenSourceBand.js'
import { WhySection } from './home/WhySection.js'

/** The home page (specs/website R6–R13): the first screen, then the sections. */
export function HomePage() {
  const { t } = useI18n()
  useDocumentTitle(t('page.title.home'), { home: true })
  return (
    <>
      <Hero />
      <FeaturesSection />
      <OpenSourceBand />
      <WhySection />
      <FaqSection />
      <CommunitySection />
    </>
  )
}
