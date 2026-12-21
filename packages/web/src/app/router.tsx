// Handwritten route table (frontend plan §2.2: code-defined routes, no file
// routing and therefore no codegen). Tree and router are built by factories,
// not module singletons, so every caller (and every test) gets fresh objects.
//
// F6.1/F6.2 reshape the tree: the app shell moves from the root route onto a
// pathless layout ("shell"), and /setup — the first-run wizard, a standalone
// window without nav rail or title band — sits outside it directly under the root.
// The root's beforeLoad enforces the F6.1 startup verdict: while the gate
// recorded `needs-setup`, every path except /setup redirects to the wizard
// (the gate only mounts the router after it knows the verdict, so the very
// first navigation already lands correctly). The chat routes carry a
// route-level errorComponent: a crash in the page (or a render without the
// provider stack, as in bare-router previews) degrades to a placeholder
// inside the shell instead of unmounting it.
//
// R100 (card U5) adds a second pathless layout beside the shell: the settings
// window ("settings-window") hosts /settings/* without the main tab band and
// icon rail, mirroring Cherry Studio's own settings window.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useParams,
  type RouterHistory,
} from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { ChatPage } from '../chat/page/ChatPage.js'
import { ExtensionsPage } from '../extensions/ExtensionsPage.js'
import { NotificationsListPage } from '../notifications/NotificationsListPage.js'
import { PlaceholderPage } from '../pages/PlaceholderPage.js'
import { StorePage } from '../pages/StorePage.js'
// R124 (card U21): the tools page — MCP Apps opened without the model.
import { ToolsPage } from '../tools/ToolsPage.js'
import { AboutPage } from '../settings/AboutPage.js'
import { SettingsPage } from '../settings/SettingsPage.js'
import { SettingsTitleBar } from '../settings/shell/SettingsTitleBar.js'
import { SetupPage } from '../setup/SetupPage.js'
import { getStartupVerdict } from '../startup/verdict.js'
import { WorkflowsPage } from '../workflow/list/WorkflowsPage.js'
import { RunForm } from '../workflow/form/RunFormDialog.js'
import { WorkflowRunPage } from '../workflow/run/WorkflowRunPage.js'
import { WorkflowBuilder } from '../workflow/builder/WorkflowBuilder.js'
import { FlowEntry } from '../workflow/FlowEntry.js'
import { SchedulesPage } from '../workflow/schedule/SchedulesPage.js'
import { AppShell } from './shell.js'
import { PageScroll } from './PageScroll.js'
import { SettingsWindowShell } from './settingsWindow.js'

export interface RoutePaths {
  home: '/'
  session: '/sessions/$id'
  workflows: '/workflows'
  /** The 「工作流」 entry: opens the last canvas directly (ui-workflow R40). */
  flow: '/flow'
  workflow: '/workflows/$id'
  workflowBuilder: '/workflows/$id/builder'
  schedules: '/schedules'
  extensions: '/extensions'
  store: '/store'
  tools: '/tools'
  notifications: '/notifications'
  settings: '/settings/$section'
  about: '/about'
  setup: '/setup'
}

export const routes: RoutePaths = {
  home: '/',
  session: '/sessions/$id',
  workflows: '/workflows',
  flow: '/flow',
  workflow: '/workflows/$id',
  workflowBuilder: '/workflows/$id/builder',
  schedules: '/schedules',
  extensions: '/extensions',
  store: '/store',
  tools: '/tools',
  notifications: '/notifications',
  settings: '/settings/$section',
  about: '/about',
  setup: '/setup',
}

function SessionPage() {
  const params = useParams({ strict: false })
  const id = params.id
  // R118 (card U19): the chat routes clip inside the shell — ChatLayout owns
  // the internal scrolling (transcript region, sidebar list). The flex row
  // gives ChatLayout's `flex-1 min-h-0` a definite height chain.
  return (
    <PageScroll clip className="flex">
      <ChatPage sessionId={typeof id === 'string' && id !== '' ? id : null} />
    </PageScroll>
  )
}

function WorkflowPage() {
  const params = useParams({ strict: false })
  const id = typeof params.id === 'string' && params.id !== '' ? params.id : ''
  // F3.3: 运行 always goes through the run-form card — the panel's
  // empty-input direct start never happens from this route.
  return (
    <WorkflowRunPage
      workflowId={id}
      renderRunForm={({ workflow, onStarted, onClose }) => (
        <RunForm workflow={workflow} onStarted={onStarted} onClose={onClose} />
      )}
    />
  )
}

function NotFoundPage() {
  return <PlaceholderPage titleKey="page.notFound.title" descriptionKey="page.notFound.hint" />
}

/**
 * F4.6 extensions overview. The page toasts on failed toggles/uninstalls, so
 * the route carries its own ToastHost: bare-router previews (and the route
 * table test) mount without AppProviders' host, and a nested host is a no-op
 * in the real app where one is already mounted above.
 */
function ExtensionsRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <ExtensionsPage />
    </ToastHost>
  )
}

/**
 * F3.1 workflow list. The page toasts on create/import failures, so the
 * route carries its own ToastHost (same rationale as ExtensionsRoute).
 */
function WorkflowsRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <WorkflowsPage />
    </ToastHost>
  )
}

/**
 * F3.2 run panel. Same host rationale as the list route; the DialogHost also
 * hosts the F3.3 run form mounted through `renderRunForm` (the form's
 * SandboxPicker resolves full-access confirmation through useDialog).
 */
function WorkflowRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <DialogHost>
        <WorkflowPage />
      </DialogHost>
    </ToastHost>
  )
}

/**
 * The workflow builder (card E2). The page toasts refusals and save errors
 * and opens the draft-recovery / delete confirms, so the route carries its
 * own ToastHost + DialogHost for bare previews — a nested host is a no-op in
 * the real app where one is already mounted above.
 */
function WorkflowBuilderRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <DialogHost>
        <WorkflowBuilderRoutePage />
      </DialogHost>
    </ToastHost>
  )
}

function WorkflowBuilderRoutePage() {
  const params = useParams({ strict: false })
  const id = typeof params.id === 'string' && params.id !== '' ? params.id : ''
  return <WorkflowBuilder workflowId={id} />
}

/**
 * R30: /about renders the real about page. The page dialogs (upstream /
 * third-party notices) and the update panel's toasts need hosts, so — like
 * the other host-dependent routes — the route carries its own ToastHost +
 * DialogHost for bare previews; a nested host is a no-op in the real app.
 */
function AboutRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <DialogHost>
        {/* R129 (E247): AboutPage is itself the content column — the route adds
            none of its own. A second one nested inside padded and capped twice
            (64px/56px around a 704px column, measured on the real host). */}
        <AboutPage layout="page" />
      </DialogHost>
    </ToastHost>
  )
}

/** Route-level crash fallback: the shell (nav, list bar) stays mounted. */
function RouteErrorPage() {
  const { t } = useTranslation()
  return (
    <PageScroll data-page="error" className="p-8">
      <h1 className="text-lg font-semibold text-foreground">{t('page.error.title')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('page.error.hint')}</p>
    </PageScroll>
  )
}

/**
 * Settings-window crash fallback 〔2026-12-13 补 · 代码审查, specs/web R148〕:
 * the settings route IS its own window (R100), so its error page keeps the
 * same window top row — the settings title bar with 返回 and the frameless
 * window keys, its leading inset taken from `useDesktopChrome()` inside the
 * bar — above the error text. Without it a crashed section left a window
 * with no title bar (no 返回, no window keys on Windows/Linux).
 */
function SettingsRouteErrorPage() {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SettingsTitleBar />
      <PageScroll data-page="error" className="p-8">
        <h1 className="text-lg font-semibold text-foreground">{t('page.error.title')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('page.error.hint')}</p>
      </PageScroll>
    </div>
  )
}

/** Test seam: the settings crash fallback mounts inside a minimal router. */
export { SettingsRouteErrorPage as SettingsRouteErrorPageForTests }

/** §9.4 新增待办: the notification list route (toast host for bare previews). */
function NotificationsRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <NotificationsListPage />
    </ToastHost>
  )
}

/**
 * F3.4 schedules. The page toasts on action failures and opens the delete /
 * create dialogs, so the route carries its own ToastHost and DialogHost:
 * bare-router previews (and the route table test) mount without
 * AppProviders' hosts, and nested hosts are no-ops in the real app where one
 * is already mounted above.
 */
function SchedulesRoute() {
  const { t } = useTranslation()
  return (
    <ToastHost labels={{ close: t('app.common.close') }}>
      <DialogHost>
        <SchedulesPage />
      </DialogHost>
    </ToastHost>
  )
}

function buildRouteTree() {
  const rootRoute = createRootRoute({
    beforeLoad: ({ location }) => {
      // F6.1: the startup gate decided setup is pending — send everything
      // except the wizard itself to the wizard. `ready`/`pending` never
      // redirect (pending means the gate has not mounted the router yet).
      if (location.pathname !== routes.setup && getStartupVerdict() === 'needs-setup') {
        throw redirect({ to: routes.setup })
      }
    },
  })

  const shellLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: 'shell',
    component: AppShell,
  })

  const setupRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: routes.setup,
    // R118 (card U19): the standalone wizard is viewport-high and scrolls
    // internally like every other route (body overflow is hidden globally).
    component: () => (
      <PageScroll className="app-vh">
        <SetupPage />
      </PageScroll>
    ),
  })

  const homeRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.home,
    // R118 (card U19): chat clips inside the shell — ChatLayout owns the
    // internal scrolling; the flex row bounds ChatLayout's flex chain.
    component: () => (
      <PageScroll clip className="flex">
        <ChatPage sessionId={null} />
      </PageScroll>
    ),
    errorComponent: RouteErrorPage,
  })

  const sessionRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.session,
    component: SessionPage,
    errorComponent: RouteErrorPage,
  })

  const workflowsRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.workflows,
    // F3.1: the real list page (list bar, create/import, template shelf,
    // recent runs) replaces the skeleton placeholder.
    component: WorkflowsRoute,
    errorComponent: RouteErrorPage,
  })

  // ui-workflow R40: the rail's 「工作流」 lands on the canvas, not the list.
  const flowRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.flow,
    component: FlowEntry,
    errorComponent: RouteErrorPage,
  })

  const workflowRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.workflow,
    // F3.2: the real run panel (step cards, approvals, history) replaces the
    // skeleton placeholder.
    component: WorkflowRoute,
    errorComponent: RouteErrorPage,
  })

  const workflowBuilderRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.workflowBuilder,
    // Card E2: the rebuilt builder — the list page's row click and 编辑 chip
    // land here, the run panel's 编辑 button navigates here.
    component: WorkflowBuilderRoute,
    errorComponent: RouteErrorPage,
  })

  const schedulesRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.schedules,
    // F3.4: the real schedules page (list, create dialog, 15 s refresh); it
    // toasts on action failures, so the route carries its own ToastHost for
    // bare previews — a nested host is a no-op in the real app.
    component: SchedulesRoute,
    errorComponent: RouteErrorPage,
  })

  const extensionsRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.extensions,
    // F4.6: the real overview (skills + MCP servers unified list) replaces
    // the skeleton placeholder.
    component: ExtensionsRoute,
    errorComponent: RouteErrorPage,
  })

  const storeRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.store,
    // R31 (E50): the store is tier 2 (specs/store 待撰写) — the route stays
    // and renders only the coming-soon empty state, no store UI. R105 (card
    // U13) adds the「已安装」entry that keeps /extensions reachable now the
    // rail no longer lists 扩展.
    component: StorePage,
  })

  const toolsRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.tools,
    // R124 (card U21): the tools page — MCP Apps opened without the model.
    // The page needs the provider stack (useApi/usePlatform), so like the
    // chat routes a bare-router preview degrades to the placeholder inside
    // the shell instead of unmounting it.
    component: ToolsPage,
    errorComponent: RouteErrorPage,
  })

  const notificationsRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.notifications,
    // §9.4 新增待办: the full notification list behind the bell's「查看全部」.
    // The page toasts on read failures, so the route carries its own
    // ToastHost for bare previews — a nested host is a no-op in the real app.
    component: NotificationsRoute,
    errorComponent: RouteErrorPage,
  })

  const aboutRoute = createRoute({
    getParentRoute: () => shellLayoutRoute,
    path: routes.about,
    // R30 (E49): the nav's 帮助 entry lands on the real about page — the
    // same component the settings 关于 section renders (F4.10 content).
    // R129 (E247): the page component (layout="page") is itself the content
    // column — the route's one page-scroll root — so the U19 scroll wrapper
    // is gone and the route nests no second column.
    component: AboutRoute,
  })

  // R100 (card U5): settings is its own window like Cherry's — a pathless
  // layout WITHOUT the main shell's title band and icon rail; the settings
  // page (title bar + nav column + content) fills the window.
  const settingsWindowLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: 'settings-window',
    component: SettingsWindowShell,
  })

  const settingsRoute = createRoute({
    getParentRoute: () => settingsWindowLayoutRoute,
    path: routes.settings,
    // F4.1: the real settings skeleton (grouped nav + appearance page);
    // sections without content keep their placeholders inside the page.
    component: SettingsPage,
    errorComponent: SettingsRouteErrorPage,
  })

  settingsWindowLayoutRoute.addChildren([settingsRoute])

  shellLayoutRoute.addChildren([
    homeRoute,
    sessionRoute,
    workflowsRoute,
    flowRoute,
    workflowRoute,
    workflowBuilderRoute,
    schedulesRoute,
    extensionsRoute,
    storeRoute,
    toolsRoute,
    notificationsRoute,
    aboutRoute,
  ])

  rootRoute.addChildren([shellLayoutRoute, settingsWindowLayoutRoute, setupRoute])

  return rootRoute
}

export function createAppRouter(history: RouterHistory | undefined = undefined) {
  const routeTree = buildRouteTree()
  return createRouter({
    routeTree,
    defaultNotFoundComponent: NotFoundPage,
    ...(history === undefined ? {} : { history }),
  })
}

/** Memory-history router for tests and previews; no browser URL is touched. */
export function createTestRouter(initialEntries: string[]) {
  return createAppRouter(createMemoryHistory({ initialEntries }))
}
