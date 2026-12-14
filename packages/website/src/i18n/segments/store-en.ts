// store page copy, English. Mirrors `store-zh.ts` key for key.
import type { storeZh } from './store-zh.js'

export const storeEn: { [K in keyof typeof storeZh]: string } = {
  'store.subtitle': 'Discover the plugins, skills and MCP servers the community builds for Infinia.',
  'store.search.label': 'Search plugins',
  'store.search.placeholder': 'Search plugins',

  'store.category.all': 'All',
  'store.category.productivity': 'Productivity',
  'store.category.developer-tools': 'Developer tools',
  'store.category.writing': 'Writing',
  'store.category.data': 'Data',
  'store.category.media': 'Media',
  'store.category.other': 'Other',

  'store.card.downloads': '{{count}} downloads',
  'store.card.downloads_one': '{{count}} download',
  'store.card.view': 'View',
  // Paid reservation (specs/store R26/R27, 〔2026-12-13 补 · 付费预留〕): no purchase flow yet
  'store.card.paid': 'Paid',

  'store.error.retry': 'Retry',
  'store.empty.title': 'No plugins found',
  'store.empty.description': 'Try a different keyword or category.',

  'store.detail.updated': 'Updated {{date}}',
  'store.detail.install': 'Install in Infinia',
  'store.detail.paidUnavailable': 'Paid plugin · not installable yet',
  'store.detail.paidNotice': 'This is a paid plugin and purchases are not available yet, so it cannot be installed right now. An account with an entitlement can install it directly inside the Infinia app.',
  'store.detail.overview': 'Overview',
  'store.detail.versions': 'Versions',
  'store.detail.info': 'Information',
  'store.detail.yanked': 'Yanked',
  'store.detail.noHomepage': '—',
  'store.detail.homepage': 'Homepage',
  'store.detail.repository': 'Repository',
  'store.detail.category': 'Category',
  'store.detail.permissions': 'Permissions',
  'store.detail.permissionsNone': 'None',
  'store.detail.size': 'Size',
  'store.detail.sha256': 'SHA-256',
  'store.detail.howToInstall': 'How to install',
  'store.detail.backToStore': 'Back to store',

  'store.install.title': 'Install instructions',
  'store.install.step1': 'Open Infinia and click "Plugins" in the left navigation bar.',
  'store.install.step2': "Paste the package id into the store's search box and open the plugin's card.",
  'store.install.step3': 'Check the version and the permissions, then click "Install".',
  'store.install.copyId': 'Copy package id',
  'store.install.copied': 'Copied',

  'store.permission.exec': 'Run local programs',
  'store.permission.network': 'Connect to network services',
}
