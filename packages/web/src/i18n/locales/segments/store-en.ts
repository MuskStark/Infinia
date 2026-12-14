// 〔2026-12-12 · card R10.22 / R10.23〕English copy for the in-app plugin store
// (specs/web R130–R133, R136). Keys mirror segments/store-zh.ts; the parity
// test keeps the two bundles aligned. Registered in locales/en.ts already —
// only append keys here. Keys with _one/_other suffixes are i18next plural
// forms (cardinal rules for zh always pick _other).
const storeEn = {
  // R130 aside and first row controls
  'app.store.resourceTypes': 'Resource types',
  'app.store.nav.all': 'All',
  'app.store.nav.mcp': 'MCP servers',
  'app.store.nav.skill': 'Skills',
  'app.store.nav.installed': 'Installed',
  'app.store.nav.extensions': 'Extensions',
  'app.store.search.placeholder': 'Search plugins',
  'app.store.installLocal': 'Install from file…',
  'app.store.openSettings': 'Store settings',
  'app.store.config.loading': 'Loading settings…',

  // R130 category pills (client-side filter, never in the query string)
  'app.store.category.all': 'All',
  'app.store.category.productivity': 'Productivity',
  'app.store.category.developer-tools': 'Developer tools',
  'app.store.category.writing': 'Writing',
  'app.store.category.data': 'Data',
  'app.store.category.media': 'Media',
  'app.store.category.other': 'Other',

  // R131 catalog card
  'app.store.card.meta': '{{publisher}} · v{{version}} · {{downloads}} downloads',
  'app.store.action.install': 'Install',
  'app.store.action.update': 'Update',
  'app.store.action.installed': 'Installed',
  'app.store.action.local': 'Local',
  // Paid reservation (specs/store R26/R27, 〔2026-12-13 补 · 付费预留〕): no purchase flow yet
  'app.store.action.paid': 'Paid',

  // Error-code copy (E249: the server's English developer message never shows)
  'app.store.error.retry': 'Retry',
  'app.store.error.generic': 'The action failed. Please try again.',
  'app.store.error.UPSTREAM_STORE_FAILED': 'The store catalog is temporarily unavailable. Please try again.',
  'app.store.error.STORE_SIGNATURE_INVALID': 'The store catalog failed its signature check and was rejected.',
  'app.store.error.UNPROCESSABLE_CLOUD_UNCONFIGURED': 'Not connected to the plugin store yet.',
  'app.store.error.PACKAGE_NOT_FOUND': 'This plugin no longer exists in the store.',
  'app.store.error.VERSION_NOT_FOUND': 'This version has been taken down.',
  'app.store.error.PACKAGE_INTEGRITY_FAILED': 'The package failed its integrity check. Installation was aborted.',
  'app.store.error.PACKAGE_INVALID': 'The package is invalid and cannot be installed.',
  'app.store.error.PACKAGE_VERSION_CONFLICT': 'The same version is already installed.',
  'app.store.error.PACKAGE_DEV_CONFLICT': 'This conflicts with a package in development.',
  'app.store.error.FORBIDDEN_ENTITLEMENT_REQUIRED': 'This plugin requires a purchase entitlement the current account does not have.',
  'app.store.error.INVALID_BODY': 'The request was refused. Please try again.',

  // Actionable empty state for the unconfigured cloud (card R10: no bare retry line)
  'app.store.unavailable.hint': 'Save the store settings to browse and install plugins.',
  'app.store.unavailable.openSettings': 'Open store settings',

  // R132 detail dialog
  'app.store.detail.overview': 'Overview',
  'app.store.detail.permissions': 'Required permissions',
  'app.store.detail.contents': 'Contents',
  'app.store.detail.versions': 'Versions',
  'app.store.detail.meta': '{{publisher}} · v{{version}} · {{downloads}} downloads · updated {{date}}',
  'app.store.detail.tag.mcp': 'MCP',
  'app.store.detail.tag.skill': 'Skill',
  'app.store.detail.paidNotice': 'This is a paid plugin. Purchases are not available yet, so it cannot be installed right now; if you have been granted an entitlement, reopen the install.',
  'app.store.detail.close': 'Close',
  'app.store.permission.exec': 'Run local programs',
  'app.store.permission.network': 'Connect to network services',
  'app.store.permission.required': 'Required',
  'app.store.permission.none': 'This plugin needs no permissions.',
  'app.store.contents.servers_one': '{{n}} MCP server',
  'app.store.contents.servers_other': '{{n}} MCP servers',
  'app.store.contents.skills_one': '{{n}} skill',
  'app.store.contents.skills_other': '{{n}} skills',
  'app.store.contents.summary': 'Contains {{servers}} and {{skills}}.',
  // Only the kind the package has is named (a skill-only pack never says "0 MCP servers").
  'app.store.contents.summaryServers': 'Contains {{servers}}.',
  'app.store.contents.summarySkills': 'Contains {{skills}}.',

  // R132 two-step install confirm panel
  'app.store.confirm.title': 'Confirm before installing',
  'app.store.confirm.hint': 'Review the permissions and contents below before installing.',
  'app.store.confirm.adding': 'This will add {{servers}} and {{skills}}.',
  'app.store.confirm.addingServers': 'This will add {{servers}}.',
  'app.store.confirm.addingSkills': 'This will add {{skills}}.',
  'app.store.confirm.checking': 'Fetching install details…',
  'app.store.confirm.localWarning': 'This is a local package not verified by the store. Make sure you trust where it came from.',
  'app.store.confirm.cancel': 'Cancel',
  'app.store.confirm.install': 'Confirm install',
  'app.store.confirm.update': 'Confirm update',
  'app.store.source.store': 'From the Infinia store · signature verified',
  'app.store.source.local': 'From a local file',
  'app.store.toast.installed': 'Installed {{name}}',
  'app.store.toast.uninstalled': 'Uninstalled {{name}}',

  // R133 installed view
  'app.store.installed.servers_one': '{{n}} server',
  'app.store.installed.servers_other': '{{n}} servers',
  'app.store.installed.skills_one': '{{n}} skill',
  'app.store.installed.skills_other': '{{n}} skills',
  'app.store.installed.installedAt': 'installed {{date}}',
  'app.store.installed.source.store': 'Store',
  'app.store.installed.source.local': 'Local',
  'app.store.installed.update': 'Update',
  'app.store.installed.uninstall': 'Uninstall',
  'app.store.installed.empty.title': 'No plugins installed yet',
  'app.store.installed.empty.hint': 'Browse the store to add MCP servers and skills.',
  'app.store.installed.empty.browse': 'Browse store',
  'app.store.uninstall.title': 'Uninstall {{name}}?',
  'app.store.uninstall.message': 'This also removes the MCP servers and skills it added.',
  'app.store.uninstall.confirm': 'Uninstall',
  'app.store.uninstall.cancel': 'Cancel',

  // R136 store settings dialog
  'app.store.config.cancel': 'Cancel',
  'app.store.config.save': 'Save',
} as const

export default storeEn
