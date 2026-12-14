/*
 * Card F1.7 navigation guard: with unsaved changes registered, leaving the
 * page opens the confirm dialog — 留下 keeps the current location, 离开 lets
 * the navigation through. Without unsaved changes no dialog appears. Plus
 * the registry contract of useUnsavedChanges (register while mounted, clear
 * on unmount, null key registers nothing), and R123 (specs/web E238): a page
 * unload is held only while changes are unsaved — a clean page closes,
 * reloads and quits at once.
 */
import {
  Outlet,
  RouterProvider,
  type RouterHistory,
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState,
} from '@tanstack/react-router'
import { fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { NavigationGuard } from './NavigationGuard.js'
import {
  hasUnsavedChanges,
  resetUnsavedChangesForTests,
  useUnsavedChanges,
} from './unsavedChanges.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  resetUnsavedChangesForTests()
  cleanup()
})

function LocationProbe() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return <div data-testid="location">{pathname}</div>
}

function GuardedPage({ dirty }: { dirty: boolean }) {
  useUnsavedChanges('draft', dirty)
  return <div data-testid="guarded">guarded page</div>
}

const WORKFLOWS_PAGE = 'workflows page'

async function renderGuarded(
  dirty: boolean,
  history: RouterHistory = createMemoryHistory({ initialEntries: ['/'] }),
) {
  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <LocationProbe />
        <NavigationGuard />
        <Outlet />
      </div>
    ),
  })
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <GuardedPage dirty={dirty} />,
  })
  const workflowsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows',
    component: () => <div>{WORKFLOWS_PAGE}</div>,
  })
  rootRoute.addChildren([homeRoute, workflowsRoute])
  const router = createRouter({ routeTree: rootRoute, history })
  const view = render(
    <DialogHost>
      <RouterProvider router={router} />
    </DialogHost>,
  )
  // RouterProvider mounts asynchronously — wait until the guarded page has
  // committed (and its useUnsavedChanges effect has run) before navigating.
  await screen.findByTestId('guarded')
  return {
    location: () => {
      const probe = document.querySelector('[data-testid="location"]')
      if (probe === null) throw new Error('location probe missing')
      return probe.textContent ?? ''
    },
    leave: () => {
      void router.navigate({ to: '/workflows' })
    },
    unmount: view.unmount,
  }
}

describe('NavigationGuard', () => {
  it('passes through without a dialog when nothing is unsaved', async () => {
    const app = await renderGuarded(false)
    app.leave()
    await screen.findByText(WORKFLOWS_PAGE)
    expect(app.location()).toBe('/workflows')
    expect(screen.queryByText('有未保存的更改')).toBeNull()
    app.unmount()
  })

  it('blocks with a confirm dialog and stays when cancelled', async () => {
    const app = await renderGuarded(true)
    app.leave()
    fireEvent.click(await screen.findByText('留下'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(app.location()).toBe('/')
    expect(screen.queryByText(WORKFLOWS_PAGE)).toBeNull()
    app.unmount()
  })

  it('navigates after confirming the dialog', async () => {
    const app = await renderGuarded(true)
    app.leave()
    fireEvent.click(await screen.findByText('离开'))
    await screen.findByText(WORKFLOWS_PAGE)
    expect(app.location()).toBe('/workflows')
    app.unmount()
  })

  it('asks again on the next attempt after a cancelled navigation', async () => {
    const app = await renderGuarded(true)
    app.leave()
    fireEvent.click(await screen.findByText('留下'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    app.leave()
    fireEvent.click(await screen.findByText('离开'))
    await screen.findByText(WORKFLOWS_PAGE)
    app.unmount()
  })
})

describe('NavigationGuard page unload (R123)', () => {
  // A browser history is the one that listens for `beforeunload`; destroy
  // it or its listener outlives the test.
  const browserHistories: RouterHistory[] = []

  function fireBeforeUnload(): boolean {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  function browserHistory(): RouterHistory {
    const history = createBrowserHistory()
    browserHistories.push(history)
    return history
  }

  afterEach(() => {
    for (const history of browserHistories.splice(0)) history.destroy()
  })

  it('holds the unload only while changes are unsaved (E238)', async () => {
    const dirty = await renderGuarded(true, browserHistory())
    await waitFor(() => expect(fireBeforeUnload()).toBe(true))
    dirty.unmount()

    const clean = await renderGuarded(false, browserHistory())
    expect(fireBeforeUnload()).toBe(false)
    clean.unmount()
  })
})

describe('useUnsavedChanges registry', () => {
  it('registers while mounted and clears on unmount', () => {
    const view = render(<GuardedPage dirty />)
    expect(hasUnsavedChanges()).toBe(true)
    view.unmount()
    expect(hasUnsavedChanges()).toBe(false)
  })

  it('a clean page and a null key register nothing', () => {
    function NullKey() {
      useUnsavedChanges(null, true)
      return null
    }
    render(<GuardedPage dirty={false} />)
    render(<NullKey />)
    expect(hasUnsavedChanges()).toBe(false)
  })
})
