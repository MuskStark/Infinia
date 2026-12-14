/*
 * E247 (specs/web R129): every main-window route body except chat and tools
 * sits in the one content column — the `@container` scroll root carrying
 * data-part="page-scroll" (single-column pages 768px, the run panel 1024px,
 * the workflow list's content area unbounded beside its 0.5px list bar), the
 * shared 16px/20px padding layer stepping at a 672px root, and page titles
 * at 22px semibold. Routes mount through the real route table exactly like
 * routes.test.tsx; the pages' own suites cover their behaviour.
 */
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../i18n/index.js'
import { jsonResponse, renderChatRoute, type ChatHarness, type FetchHandler } from '../test/chatHarness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const FS22 = 'text-[length:var(--fs-22)]'
const FS18 = 'text-[length:var(--fs-18)]'

/** The about page answers the health query; the other routes 404 their reads. */
const aboutHandler: FetchHandler = (request) => {
  if (request.url.pathname === '/api/v1/health') {
    return jsonResponse(200, { status: 'ok', version: '9.9.9-test' })
  }
  return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
}

async function renderRoute(path: string): Promise<ChatHarness> {
  const harness = renderChatRoute(path, path === '/about' ? { handler: aboutHandler } : {})
  await waitFor(() => {
    expect(document.querySelector('[data-part="page-scroll"]')).not.toBeNull()
  })
  return harness
}

const has = (className: string, token: string): boolean => className.split(/\s+/).includes(token)

const classOf = (selector: string): string => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no element for ${selector}`)
  return element.getAttribute('class') ?? ''
}

/** E247: the single-column routes' one page-scroll root IS the content column. */
function expectOneContentColumn(): void {
  const roots = document.querySelectorAll('[data-part="page-scroll"]')
  expect(roots).toHaveLength(1)
  const rootClass = roots[0]!.getAttribute('class') ?? ''
  for (const token of ['@container', 'overflow-y-auto']) {
    expect(has(rootClass, token), token).toBe(true)
  }
  const padClass = classOf('[data-part="page-scroll"] > div')
  for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
    expect(has(padClass, token), token).toBe(true)
  }
  const columnClass = classOf('[data-part="page-scroll"] > div > div')
  for (const token of ['mx-auto', 'max-w-3xl']) {
    expect(has(columnClass, token), token).toBe(true)
  }
  // …and it is the ONLY column. A column nested inside pads and caps twice:
  // measured on the real host for /about before this guard — 64px/56px of
  // padding around a 704px column. The padding layer is what doubles, so the
  // guard looks at everything below the column's own padding layer for a
  // second element carrying its class combination (a bare `@container` on a
  // card is legitimate: cards query their own width).
  const body = roots[0]!.firstElementChild!.firstElementChild!
  const nested = [body, ...body.querySelectorAll('*')].filter((element) => {
    const tokens = (element.getAttribute('class') ?? '').split(/\s+/)
    return tokens.includes('px-4') && tokens.includes('py-5') && tokens.includes('@2xl:px-8') && tokens.includes('@2xl:py-7')
  })
  expect(nested.map((element) => element.getAttribute('class'))).toEqual([])
  expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(0)
}

/** R129 ④: every h1 outside the shared workflow list bar is a 22px title. */
function expectContentTitlesAt22px(): void {
  const headings = Array.from(document.querySelectorAll('h1')).filter(
    (heading) => heading.closest('[data-part="workflow-list-bar"]') === null,
  )
  expect(headings.length).toBeGreaterThanOrEqual(1)
  for (const heading of headings) {
    expect(has(heading.getAttribute('class') ?? '', FS22), heading.textContent ?? '').toBe(true)
  }
}

/** The list bar's own title stays the --fs-18 one (R129 ③: its metrics are unchanged). */
function expectListBarTitleAt18px(): void {
  const title = document.querySelector('[data-part="workflow-list-bar"] h1')
  expect(title).not.toBeNull()
  expect(has(title!.getAttribute('class') ?? '', FS18)).toBe(true)
}

/** E247: the pre-R129 per-page widths and paddings left no trace. */
function expectNoLegacyWidths(harness: ChatHarness, ...banned: string[]): void {
  for (const element of harness.view.container.querySelectorAll('*')) {
    const tokens = (element.getAttribute('class') ?? '').split(/\s+/)
    for (const token of banned) {
      expect(tokens, element.getAttribute('class') ?? '').not.toContain(token)
    }
  }
}

describe('main-window page columns (specs/web R129, E247)', () => {
  it.each([
    ['/schedules', '定时任务'],
    ['/extensions', '扩展'],
    ['/notifications', '全部通知'],
    // /store left this table (card R10.22): R130 re-points it at the fill
    // master-page — the dedicated test below covers its column shape.
  ] as const)('wraps %s in exactly one content column with a 22px title', async (path, heading) => {
    const harness = await renderRoute(path)
    const title = await screen.findByRole('heading', { name: heading })
    expectOneContentColumn()
    expect(has(title.getAttribute('class') ?? '', FS22), heading).toBe(true)
    expectNoLegacyWidths(harness, 'p-8', 'max-w-[772px]')
    // the notification page's old wrapper died as a unit: no px-6 + py-6 anywhere
    for (const element of harness.view.container.querySelectorAll('*')) {
      const tokens = (element.getAttribute('class') ?? '').split(/\s+/)
      if (tokens.includes('px-6')) {
        expect(tokens.includes('py-6'), element.getAttribute('class') ?? '').toBe(false)
      }
    }
  })

  it('wraps /store in the fill clip column with a 22px title (R130, E248, card R10.22)', async () => {
    const harness = await renderRoute('/store')
    const title = await screen.findByRole('heading', { name: '插件' })
    const roots = document.querySelectorAll('[data-part="page-scroll"]')
    expect(roots).toHaveLength(1)
    const rootClass = roots[0]!.getAttribute('class') ?? ''
    // The store is a master-page: the root clips and the aside/right column
    // own the internal scrolling (R130's revision of the 768 single-column).
    expect(has(rootClass, '@container'), '@container').toBe(true)
    expect(has(rootClass, 'overflow-hidden'), 'overflow-hidden').toBe(true)
    const padClass = classOf('[data-part="page-scroll"] > div')
    for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
      expect(has(padClass, token), token).toBe(true)
    }
    const columnClass = classOf('[data-part="page-scroll"] > div > div')
    expect(has(columnClass, 'max-w-none'), 'max-w-none').toBe(true)
    expect(has(columnClass, 'max-w-3xl'), 'no 768 column on /store').toBe(false)
    expect(has(title.getAttribute('class') ?? '', FS22), 'store title').toBe(true)
    expectNoLegacyWidths(harness, 'p-8', 'max-w-[772px]')
  })

  it('wraps /about in exactly one content column (no in-page heading, R87)', async () => {
    const harness = await renderRoute('/about')
    expect(await screen.findByText('版本 9.9.9-test')).toBeTruthy()
    expectOneContentColumn()
    // R87: the about page carries no in-page heading — the version line marks it.
    expect(document.querySelector('h1')).toBeNull()
    expectNoLegacyWidths(harness, 'p-8', 'max-w-[772px]')
  })

  it('gives the workflow list an unbounded content area beside the 0.5px list bar', async () => {
    const harness = await renderRoute('/workflows')
    await screen.findByRole('heading', { name: '工作流' })
    const contentClass = classOf('[aria-label="工作流内容区"]')
    expect(has(contentClass, '@container')).toBe(true)
    const padClass = classOf('[aria-label="工作流内容区"] > div')
    for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
      expect(has(padClass, token), token).toBe(true)
    }
    const columnClass = classOf('[aria-label="工作流内容区"] > div > div')
    expect(has(columnClass, 'max-w-none')).toBe(true)
    expect(has(columnClass, 'max-w-3xl')).toBe(false)
    expectNoLegacyWidths(harness, 'max-w-[960px]')
    expect(has(classOf('[data-part="workflow-list-bar"]'), 'border-r-[0.5px]')).toBe(true)
    // the list page's only h1 is the bar's --fs-18 title (R129 ③)
    expectListBarTitleAt18px()
  })

  it('gives the run panel a 1024px column and a 22px title', async () => {
    const harness = await renderRoute('/workflows/wf-42')
    await screen.findByRole('heading', { name: '工作流 wf-42' })
    const columnClass = classOf('[aria-label="运行面板"] > div > div')
    expect(has(columnClass, 'max-w-5xl')).toBe(true)
    expect(has(columnClass, 'max-w-3xl')).toBe(false)
    expectNoLegacyWidths(harness, 'max-w-[920px]')
    expectContentTitlesAt22px()
    expectListBarTitleAt18px()
  })
})
