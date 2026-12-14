import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isPlainLeftClick, Link, matchPath, navigate, RouterProvider, useDocumentTitle, useRoute } from './router.js'

function Location() {
  const { path, query } = useRoute()
  return <output data-testid="location">{`${path}?${query.toString()}`}</output>
}

function mount(url: string) {
  window.history.replaceState(null, '', url)
  return render(
    <RouterProvider>
      <Location />
    </RouterProvider>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('matchPath', () => {
  it('extracts parameters and rejects a different shape', () => {
    expect(matchPath('/store/:id', '/store/app.infinia.doc-tools')).toEqual({ id: 'app.infinia.doc-tools' })
    expect(matchPath('/store/:id', '/store')).toBeNull()
    expect(matchPath('/store/:id', '/store/a/b')).toBeNull()
    expect(matchPath('/legal/terms', '/legal/privacy')).toBeNull()
    expect(matchPath('/', '/')).toEqual({})
  })

  it('decodes a percent-encoded parameter', () => {
    expect(matchPath('/store/:id', '/store/a%2Fb')).toEqual({ id: 'a/b' })
    expect(matchPath('/store/:id', '/store/%E0%A4%A')).toBeNull()
  })
})

describe('RouterProvider', () => {
  it('reads the location, drops a trailing slash and keeps the query', () => {
    mount('/download/?x=1')
    expect(screen.getByTestId('location').textContent).toBe('/download?x=1')
  })

  it('follows navigate and the back button', async () => {
    mount('/')
    act(() => navigate('/store?q=doc'))
    expect(screen.getByTestId('location').textContent).toBe('/store?q=doc')
    // jsdom answers history.back() with an asynchronous popstate.
    await act(async () => {
      window.history.back()
      await new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }))
    })
    expect(window.location.pathname).toBe('/')
    act(() => navigate('/account', { replace: true }))
    expect(window.location.pathname).toBe('/account')
  })
})

describe('Link', () => {
  it('E20 navigates in-app on a plain left click', () => {
    const push = vi.spyOn(window.history, 'pushState')
    render(
      <RouterProvider>
        <Link to="/download">download</Link>
      </RouterProvider>,
    )
    const anchor = screen.getByRole('link', { name: 'download' })
    fireEvent.click(anchor, { button: 0 })
    expect(push).toHaveBeenCalledWith(null, '', '/download')
    expect(window.location.pathname).toBe('/download')
  })

  it('E20 leaves a modifier click to the browser', () => {
    const push = vi.spyOn(window.history, 'pushState')
    render(<Link to="/download">download</Link>)
    fireEvent.click(screen.getByRole('link', { name: 'download' }), { button: 0, metaKey: true })
    fireEvent.click(screen.getByRole('link', { name: 'download' }), { button: 1 })
    expect(push).not.toHaveBeenCalled()
  })

  it('does not intercept another origin or a prevented event', () => {
    const push = vi.spyOn(window.history, 'pushState')
    render(
      <>
        <Link to="https://elsewhere.example/x">other</Link>
        <Link to="/download" onClick={(event) => event.preventDefault()}>
          stopped
        </Link>
      </>,
    )
    fireEvent.click(screen.getByRole('link', { name: 'other' }))
    fireEvent.click(screen.getByRole('link', { name: 'stopped' }))
    expect(push).not.toHaveBeenCalled()
    expect(isPlainLeftClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false } as never)).toBe(true)
  })
})

describe('useDocumentTitle', () => {
  it('formats content pages and the home page', () => {
    function Titled() {
      useDocumentTitle('下载')
      return null
    }
    render(<Titled />)
    expect(document.title).toBe('下载 · Infinia')
    function Home() {
      useDocumentTitle('Infinia — The local-first AI workbench', { home: true })
      return null
    }
    render(<Home />)
    expect(document.title).toBe('Infinia — The local-first AI workbench')
  })
})
