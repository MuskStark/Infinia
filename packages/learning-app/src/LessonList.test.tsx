import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LessonList } from './LessonList.js'
import { dictionary } from './i18n.js'
import { fail, LESSONS_PAGE, makeBridge, ok, renderWithBridge } from './TestSupport.js'

const dict = dictionary('zh')

afterEach(() => {
  cleanup()
})

function pageOf(page: number, kind: 'major' | 'elective', items: readonly unknown[]): Record<string, unknown> {
  return { kind, page, pageSize: 16, totalCount: null, items }
}

/** A full wire page: R11 fixes the platform's page size at 16. */
function sixteen(): unknown[] {
  return Array.from({ length: 16 }, (_, index) => ({
    lessonId: index + 1,
    name: `课程 ${index + 1}`,
    classHour: 1,
    isOnline: 1,
    isPassed: 0,
  }))
}

describe('LessonList', () => {
  it('loads the major list on mount and renders rows with hours and status', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok(pageOf(1, 'major', LESSONS_PAGE.items))))
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    expect(await screen.findByText('安全生产第一课')).toBeTruthy()
    expect(lessons).toHaveBeenCalledWith({ kind: 'major', page: 1 })
    expect(screen.getByText('消防安全知识')).toBeTruthy()
    expect(screen.getByText('1.5')).toBeTruthy()
    expect(screen.getByText(dict['lessons.passed'])).toBeTruthy()
    expect(screen.getByText(dict['lessons.failed'])).toBeTruthy()
    expect(screen.getByText(dict['common.dash'])).toBeTruthy()
  })

  it('the pager disables 上一页 at page 1 and enables 下一页 on a full page', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok(pageOf(1, 'major', sixteen()))))
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    await screen.findByText('课程 1')
    const previous = screen.getByRole('button', { name: dict['common.previous'] }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: dict['common.next'] }) as HTMLButtonElement
    expect(previous.disabled).toBe(true)
    expect(next.disabled).toBe(false)
  })

  it('下一页 fetches page 2; a short page disables it again', async () => {
    const lessons = vi.fn((args: { kind: string; page?: number }) =>
      Promise.resolve(
        args.page === 2
          ? ok(pageOf(2, 'major', LESSONS_PAGE.items.slice(0, 2)))
          : ok(pageOf(1, 'major', sixteen())),
      ),
    )
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    await screen.findByText('课程 1')
    fireEvent.click(screen.getByRole('button', { name: dict['common.next'] }))
    await waitFor(() => expect(lessons).toHaveBeenCalledWith({ kind: 'major', page: 2 }))
    await waitFor(() => {
      const next = screen.getByRole('button', { name: dict['common.next'] }) as HTMLButtonElement
      expect(next.disabled).toBe(true)
    })
    expect(screen.getByText(dict['common.page'].replace('{page}', '2'))).toBeTruthy()
  })

  it('totalCount closes the pager even on a full page', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok({ ...pageOf(1, 'major', LESSONS_PAGE.items), totalCount: 16 })))
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    await screen.findByText('安全生产第一课')
    const next = screen.getByRole('button', { name: dict['common.next'] }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
  })

  it('switching the kind resets to page 1 and fetches the elective kind', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok(pageOf(1, 'elective', LESSONS_PAGE.items))))
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    await screen.findByText('安全生产第一课')
    fireEvent.click(screen.getByRole('button', { name: dict['lessons.kindElective'] }))
    await waitFor(() => expect(lessons).toHaveBeenCalledWith({ kind: 'elective', page: 1 }))
    expect(screen.getByRole('button', { name: dict['lessons.kindElective'] }).getAttribute('aria-pressed')).toBe('true')
  })

  it('a failed load shows the mapped error and keeps the rows already on screen', async () => {
    const lessons = vi.fn((args: { kind: string; page?: number }) =>
      Promise.resolve(args.page === 1 ? ok(pageOf(1, 'major', sixteen())) : fail('SESSION_EXPIRED')),
    )
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    await screen.findByText('课程 1')
    fireEvent.click(screen.getByRole('button', { name: dict['common.next'] }))
    expect((await screen.findByRole('alert')).textContent).toContain(dict['errors.sessionExpired'])
    expect(screen.getByText('课程 1')).toBeTruthy()
  })

  it('clicking a row reports the lesson and the active kind', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok(pageOf(1, 'major', LESSONS_PAGE.items))))
    const bridge = makeBridge({ lessons })
    const onOpen = vi.fn()
    renderWithBridge(<LessonList dict={dict} onOpen={onOpen} />, bridge)
    await screen.findByText('安全生产第一课')
    fireEvent.click(screen.getByText('安全生产第一课'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ lessonId: 101 })
    expect(onOpen.mock.calls[0]?.[1]).toBe('major')
  })

  it('an empty page shows the empty text instead of rows', async () => {
    const lessons = vi.fn(() => Promise.resolve(ok(pageOf(1, 'major', []))))
    const bridge = makeBridge({ lessons })
    renderWithBridge(<LessonList dict={dict} onOpen={vi.fn()} />, bridge)
    expect(await screen.findByText(dict['lessons.empty'])).toBeTruthy()
  })
})
