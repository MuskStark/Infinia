import {
  createContext,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'

/*
 * The website's router (specs/website R24): a hand-written minimum. Paths
 * are read from `location`, `navigate` pushes a history entry and tells the
 * provider, `<Link>` turns a plain left click into a `navigate` and leaves
 * every other click (modifier keys, middle button, other origin) to the
 * browser. There is no server route behind any document path — the host
 * answers all of them with the same `index.html`.
 */

export interface Route {
  /** The pathname without a trailing slash (`/` for the root). */
  path: string
  query: URLSearchParams
}

const RouteContext = createContext<Route>({ path: '/', query: new URLSearchParams() })

function readLocation(): Route {
  const { pathname, search } = window.location
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return { path, query: new URLSearchParams(search) }
}

/** `true` when the click is the plain "follow this link" gesture. */
export function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** `true` when `href` stays on this origin (a path, or an absolute URL of ours). */
export function isSameOriginHref(href: string): boolean {
  try {
    return new URL(href, window.location.href).origin === window.location.origin
  } catch {
    return false
  }
}

/** Pushes `to` and notifies the provider; `replace` swaps the current entry. */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (options.replace === true) window.history.replaceState(null, '', to)
  else window.history.pushState(null, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(readLocation)

  useEffect(() => {
    const onPopState = (): void => setRoute(readLocation())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const value = useMemo(() => route, [route])
  return <RouteContext.Provider value={value}>{children}</RouteContext.Provider>
}

/** The current path and query. */
export function useRoute(): Route {
  return useContext(RouteContext)
}

/**
 * The parameters of `pattern` against the current path (`/store/:id` →
 * `{ id }`), or `null` when the path does not match.
 */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split('/').filter((part) => part !== '')
  const actual = path.split('/').filter((part) => part !== '')
  if (expected.length !== actual.length) return null
  const params: Record<string, string> = {}
  for (let index = 0; index < expected.length; index += 1) {
    const segment = expected[index]
    const value = actual[index]
    if (segment === undefined || value === undefined) return null
    if (segment.startsWith(':')) {
      try {
        params[segment.slice(1)] = decodeURIComponent(value)
      } catch {
        return null
      }
    } else if (segment !== value) return null
  }
  return params
}

export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string
}

/** An `<a>` that navigates in-app on a plain left click and behaves normally otherwise. */
export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event)
    if (event.defaultPrevented) return
    if (!isPlainLeftClick(event) || !isSameOriginHref(to)) return
    event.preventDefault()
    navigate(to)
  }
  return (
    <a href={to} onClick={handleClick} {...rest}>
      {children}
    </a>
  )
}

/**
 * Sets the document title. Content pages read "<title> · Infinia"; the home
 * page leads with the product ("<name> — <tagline>").
 */
export function useDocumentTitle(title: string, options: { home?: boolean } = {}): void {
  useEffect(() => {
    document.title = options.home === true ? title : `${title} · Infinia`
  }, [title, options.home])
}
