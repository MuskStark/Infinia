/*
 * Shared world of the skills page tests (R89): three skills behind the fake
 * fetch Api, rendered inside a memory router (the page navigates to the home
 * route and the store) and a fake desktop platform (folder picker, reveal).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Skill } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../chat/session/api.js'
import {
  createFakeApi,
  jsonResponse,
  noContentResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { SkillsSettingsPage } from './SkillsSettingsPage.js'

export const SKILLS: Skill[] = [
  {
    id: 'doc-md',
    name: 'doc-md',
    description: 'Turn documents into markdown.',
    enabled: true,
    source: 'builtin',
    directory: '/skills/doc-md',
  },
  {
    id: 'my-skill',
    name: 'my-skill',
    description: 'A local authoring skill.',
    enabled: false,
    source: 'user',
    directory: '/skills/my-skill',
  },
  {
    id: 'team-style',
    name: 'team-style',
    description: 'Project writing style guide.',
    enabled: true,
    source: 'project',
    directory: '/skills/team-style',
  },
]

export const DISCOVERED = [
  { id: 'code-review', name: 'Code review', description: 'Review a diff.', directory: '/home/me/.claude/skills/code-review', agent: 'Claude Code' },
]

export interface SkillsWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  failPatch: () => void
}

export function skillsWorld(): SkillsWorld {
  const requests: RecordedRequest[] = []
  const skills = [...SKILLS]
  let patchFails = false
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/skills') {
      return jsonResponse(200, { items: skills, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/skills/discover') {
      return jsonResponse(200, { items: DISCOVERED })
    }
    if (request.method === 'POST' && pathname === '/api/v1/skills/import') {
      const { directory } = JSON.parse(request.bodyText ?? '{}') as { directory: string }
      const imported: Skill = { id: 'imported', name: 'Imported', description: 'd', enabled: true, source: 'user', directory: `/data/skills/imported` }
      void directory
      skills.push(imported)
      return jsonResponse(200, imported)
    }
    if (request.method === 'POST' && pathname === '/api/v1/skills/export') {
      const { directory } = JSON.parse(request.bodyText ?? '{}') as { directory: string }
      return jsonResponse(200, { exported: ['doc-md', 'team-style'], directory })
    }
    if (request.method === 'PATCH' && pathname.startsWith('/api/v1/skills/')) {
      if (patchFails) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as { enabled?: boolean }
      const id = pathname.split('/')[4]
      const current = skills.find((skill) => skill.id === id) ?? skills[0]!
      return jsonResponse(200, { ...current, enabled: body.enabled ?? current.enabled })
    }
    if (request.method === 'DELETE' && pathname.startsWith('/api/v1/skills/')) {
      const id = pathname.split('/')[4]!
      if (id === 'doc-md') {
        return jsonResponse(409, { error: { code: 'SKILL_BUILTIN_CONFLICT', message: 'builtin skills are protected' } })
      }
      const at = skills.findIndex((skill) => skill.id === id)
      if (at >= 0) skills.splice(at, 1)
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return {
    handler,
    requests,
    failPatch: () => {
      patchFails = true
    },
  }
}

export interface Rendered {
  requests: RecordedRequest[]
  platform: ReturnType<typeof createFakePlatform>
  history: ReturnType<typeof createMemoryHistory>
}

/** Renders the skills page at `/settings/skills` inside a memory router. */
export function renderSkills(
  handler: FetchHandler,
  options: Parameters<typeof createFakePlatform>[0] = { desktop: true, directory: '/picked/skill' },
): Rendered {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const platform = createFakePlatform(options)
  const providers = (children: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>{children}</PlatformProvider>
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <div data-testid="route-home" /> })
  const storeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/store', component: () => <div data-testid="route-store" /> })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: () => providers(<SkillsSettingsPage api={fake.api} />),
  })
  const history = createMemoryHistory({ initialEntries: ['/settings/skills'] })
  const router = createRouter({ routeTree: rootRoute.addChildren([homeRoute, storeRoute, settingsRoute]), history })
  render(<RouterProvider router={router} />)
  return { requests: fake.requests, platform, history }
}
