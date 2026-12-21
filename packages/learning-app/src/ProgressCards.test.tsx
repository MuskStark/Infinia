import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProgressCards } from './ProgressCards.js'
import { dictionary } from './i18n.js'
import { PROGRESS } from './TestSupport.js'
import type { ProgressView } from './types.js'

const dict = dictionary('zh')

afterEach(() => {
  cleanup()
})

function cardOf(title: string): string {
  const heading = screen.getByText(title)
  return heading.parentElement?.textContent ?? ''
}

describe('ProgressCards', () => {
  it('the loaded major card shows hours, percent, 剩余 and the platform pass string verbatim', () => {
    render(<ProgressCards dict={dict} progress={PROGRESS} />)
    const card = cardOf(dict['progress.major'])
    expect(card).toContain('10.0 / 45.0 学时')
    expect(card).toContain('22% 完成')
    expect(card).toContain('剩余 35.0')
    // R10: ispass1 rides along exactly as the platform spelled it, here the raw "0".
    expect(card).toContain('0')
    expect(card).not.toContain(dict['progress.done'])
  })

  it('the reached elective card shows 已达标 once — a platform text that repeats the chip is not printed twice', () => {
    render(<ProgressCards dict={dict} progress={PROGRESS} />)
    const card = cardOf(dict['progress.elective'])
    expect(card).toContain('20.0 / 15.0 学时')
    expect(card).toContain('133% 完成')
    expect(card.match(/已达标/g)?.length ?? 0).toBe(1)
  })

  it('a platform pass text other than the chip is shown verbatim next to it', () => {
    render(<ProgressCards dict={dict} progress={{ ...PROGRESS, electivePassed: '通过' }} />)
    const card = cardOf(dict['progress.elective'])
    expect(card).toContain(dict['progress.done'])
    expect(card).toContain('通过')
  })

  it('exactly reaching the goal counts as 已达标', () => {
    const progress: ProgressView = { ...PROGRESS, majorTotal: 45, majorGoal: 45, majorPassed: null }
    render(<ProgressCards dict={dict} progress={progress} />)
    expect(cardOf(dict['progress.major'])).toContain(dict['progress.done'])
  })

  it('the unloaded state shows 0.0 / 0.0 学时, 剩余 0.0 and 0% 完成', () => {
    render(<ProgressCards dict={dict} progress={null} />)
    const card = cardOf(dict['progress.major'])
    expect(card).toContain('0.0 / 0.0 学时')
    expect(card).toContain('0% 完成')
    expect(card).toContain('剩余 0.0')
    expect(cardOf(dict['progress.elective'])).toContain('0.0 / 0.0 学时')
  })

  it('a null platform pass string adds no caption', () => {
    const progress: ProgressView = { ...PROGRESS, majorPassed: null }
    render(<ProgressCards dict={dict} progress={progress} />)
    const card = cardOf(dict['progress.major'])
    // The status text 剩余 35.0 is still there; the verbatim caption is not.
    expect(card).toContain('剩余 35.0')
    expect(card).not.toContain('已达标')
  })
})
