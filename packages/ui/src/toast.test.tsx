/*
 * Card F1.4 tests for the toast host. They exercise the behaviour the card
 * pins: 6s auto-dismiss (with fake timers), duration 0 never auto-dismisses,
 * manual close, hover pauses the countdown, at most three visible with the
 * fourth queued FIFO, the polite live region, and the hook error without a
 * provider.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastHost, useToast, type ToastApi } from './toast.js'

function Trigger({ run }: { run: (api: ToastApi) => void }) {
  const toast = useToast()
  return (
    <button onClick={() => run(toast)} type="button">
      trigger
    </button>
  )
}

function renderToastHost(run: (api: ToastApi) => void) {
  render(
    <ToastHost labels={{ close: '关闭' }}>
      <Trigger run={run} />
    </ToastHost>
  )
  fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
}

function viewport(): Element {
  const element = document.querySelector('[data-toast-viewport]')
  if (!element) {
    throw new Error('toast viewport is not mounted')
  }
  return element
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('toast auto-dismiss', () => {
  it('dismisses after the default 6 seconds', () => {
    renderToastHost((toast) => toast.success('已导出', { title: '完成' }))
    expect(screen.getByText('已导出')).toBeTruthy()
    expect(screen.getByText('完成')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(5999)
    })
    expect(screen.getByText('已导出')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByText('已导出')).toBeNull()
    expect(viewport().childElementCount).toBe(0)
  })

  it('keeps duration-0 toasts until closed manually', () => {
    renderToastHost((toast) => toast.error('后台任务失败', { duration: 0 }))
    act(() => {
      vi.advanceTimersByTime(60000)
    })
    expect(screen.getByText('后台任务失败')).toBeTruthy()
  })
})

describe('toast manual close', () => {
  it('removes the toast when the localized close button is clicked', () => {
    renderToastHost((toast) => toast.info('已复制路径'))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByText('已复制路径')).toBeNull()
  })
})

describe('toast hover pause', () => {
  it('pauses the countdown while the pointer is over the viewport', () => {
    renderToastHost((toast) => toast.info('悬停我不消失'))
    const region = viewport()

    fireEvent.mouseEnter(region)
    fireEvent.mouseOver(region)
    act(() => {
      vi.advanceTimersByTime(12000)
    })
    expect(screen.getByText('悬停我不消失')).toBeTruthy()

    fireEvent.mouseLeave(region)
    fireEvent.mouseOut(region)
    act(() => {
      vi.advanceTimersByTime(6000)
    })
    expect(screen.queryByText('悬停我不消失')).toBeNull()
  })
})

describe('toast queue', () => {
  it('renders at most three toasts and shows the fourth when a slot frees', () => {
    renderToastHost((toast) => {
      toast.info('第一条')
      toast.info('第二条')
      toast.info('第三条')
      toast.info('第四条')
    })
    expect(screen.getByText('第一条')).toBeTruthy()
    expect(screen.getByText('第三条')).toBeTruthy()
    expect(screen.queryByText('第四条')).toBeNull()
    expect(viewport().childElementCount).toBe(3)

    // Closing the oldest toast promotes the queued fourth one.
    const closeButtons = screen.getAllByRole('button', { name: '关闭' })
    const oldest = closeButtons[0]
    if (!oldest) {
      throw new Error('expected the visible toasts to expose close buttons')
    }
    fireEvent.click(oldest)
    expect(screen.queryByText('第一条')).toBeNull()
    expect(screen.getByText('第四条')).toBeTruthy()
    expect(viewport().childElementCount).toBe(3)
  })

  it('starts the queued toast countdown only when it becomes visible', () => {
    renderToastHost((toast) => {
      toast.info('占位一')
      toast.info('占位二')
      toast.info('占位三')
      toast.info('排队四')
    })
    act(() => {
      vi.advanceTimersByTime(6000)
    })
    // The three visible toasts expired; the queued one just mounted with a fresh 6s.
    expect(screen.getByText('排队四')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(5999)
    })
    expect(screen.getByText('排队四')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByText('排队四')).toBeNull()
  })
})

describe('toast live region', () => {
  it('announces through a persistent polite live region', () => {
    render(
      <ToastHost labels={{ close: '关闭' }}>
        <Trigger run={() => undefined} />
      </ToastHost>
    )
    expect(viewport().getAttribute('aria-live')).toBe('polite')
  })
})

describe('useToast without a provider', () => {
  it('throws a developer error naming the required host', () => {
    function BareConsumer() {
      useToast()
      return null
    }
    expect(() => render(<BareConsumer />)).toThrow(
      'useToast must be used inside <ToastHost>: no toast provider is mounted above this component.'
    )
  })
})
