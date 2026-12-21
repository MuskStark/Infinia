import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LessonDetail } from './LessonDetail.js'
import { dictionary } from './i18n.js'
import { DETAIL } from './TestSupport.js'
import type { LessonView } from './types.js'

const dict = dictionary('zh')

afterEach(() => {
  cleanup()
})

const lesson: LessonView = { lessonId: 101, name: '安全生产第一课', classHour: 1.5, isOnline: 1, isPassed: 0 }

function rowOf(name: string): string {
  return screen.getByText(name).closest('div')?.textContent ?? ''
}

describe('LessonDetail', () => {
  it('renders the header with the progress and one row per courseware', () => {
    const onBack = vi.fn()
    render(<LessonDetail dict={dict} lesson={lesson} detail={DETAIL} loading={false} error={null} onBack={onBack} />)
    expect(screen.getByText('安全生产第一课 · 60%')).toBeTruthy()
    expect(rowOf('第一讲 入门')).toContain('已学 600 秒 / 2220 秒')
    expect(rowOf('第一讲 入门')).toContain('27%')
    expect(rowOf('第三讲 考核')).toContain('已学 3661 秒 / 3661 秒')
    expect(rowOf('第三讲 考核')).toContain(dict['detail.completed'])
  })

  it('missing seconds and progress show — in their slots', () => {
    render(<LessonDetail dict={dict} lesson={lesson} detail={DETAIL} loading={false} error={null} onBack={vi.fn()} />)
    const row = rowOf('第二讲 实操')
    expect(row).toContain('已学 — 秒 / — 秒')
    expect(row).toContain(dict['common.dash'])
  })

  it('返回列表 reports the back action', () => {
    const onBack = vi.fn()
    render(<LessonDetail dict={dict} lesson={lesson} detail={DETAIL} loading={false} error={null} onBack={onBack} />)
    fireEvent.click(screen.getByRole('button', { name: dict['common.back'] }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('a pending answer shows the loading text', () => {
    render(<LessonDetail dict={dict} lesson={lesson} detail={null} loading={true} error={null} onBack={vi.fn()} />)
    expect(screen.getByText(dict['detail.loading'])).toBeTruthy()
  })

  it('a failed detail call shows the error without dropping the back button', () => {
    const onBack = vi.fn()
    render(<LessonDetail dict={dict} lesson={lesson} detail={null} loading={false} error={dict['errors.progressMissing']} onBack={onBack} />)
    expect(screen.getByRole('alert').textContent).toContain(dict['errors.progressMissing'])
    expect(screen.getByRole('button', { name: dict['common.back'] })).toBeTruthy()
  })

  it('a lesson without coursewares shows the empty text', () => {
    render(
      <LessonDetail
        dict={dict}
        lesson={lesson}
        detail={{ ...DETAIL, coursewares: [] }}
        loading={false}
        error={null}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getByText(dict['detail.empty'])).toBeTruthy()
  })
})
