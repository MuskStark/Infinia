import { matchPath, useRoute } from '../../lib/router.js'
import { StoreDetailPage } from './StoreDetailPage.js'
import { StoreDirectoryPage } from './StoreDirectoryPage.js'

/*
 * The store entry (specs/website R24): `/store` is the directory, `/store/:id`
 * a detail page. Each page sets its own document title.
 */
export default function StorePages() {
  const { path } = useRoute()
  const params = matchPath('/store/:id', path)
  const id = params?.id
  return id === undefined ? <StoreDirectoryPage /> : <StoreDetailPage id={id} />
}
