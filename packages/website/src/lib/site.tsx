import { type Account, PortalSessionSchema, type SiteConfig, SiteConfigSchema } from '@infinia/v2-protocol'
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react'

import { api } from './api.js'

/*
 * What the website knows before its first paint (specs/website R25): the
 * runtime site configuration and, in parallel, whether the visitor is signed
 * in. `main.tsx` waits for {@link loadSite} and renders nothing before it, so
 * the header never flashes a signed-out state. A configuration that cannot be
 * read falls back to {@link DEFAULT_SITE_CONFIG} — the site stays usable and
 * merely hides what it does not know (links, the release).
 */

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  name: 'Infinia',
  origin: '',
  docsUrl: null,
  repositoryUrl: null,
  supportEmail: null,
  businessEmail: null,
  mailConfigured: false,
  release: null,
}

export interface SiteBootstrap {
  config: SiteConfig
  account: Account | null
}

/** `GET /api/v1/site/config`; the default when the call fails or the shape is wrong. */
export async function loadSiteConfig(): Promise<SiteConfig> {
  try {
    const parsed = SiteConfigSchema.safeParse(await api.get('/api/v1/site/config'))
    return parsed.success ? parsed.data : DEFAULT_SITE_CONFIG
  } catch {
    return DEFAULT_SITE_CONFIG
  }
}

/** `GET /api/v1/auth/session`; signed out when the call fails. */
export async function loadSession(): Promise<Account | null> {
  try {
    const parsed = PortalSessionSchema.safeParse(await api.get('/api/v1/auth/session'))
    return parsed.success ? parsed.data.account : null
  } catch {
    return null
  }
}

export async function loadSite(): Promise<SiteBootstrap> {
  const [config, account] = await Promise.all([loadSiteConfig(), loadSession()])
  return { config, account }
}

interface SiteValue {
  config: SiteConfig
  account: Account | null
  /** Replaces the signed-in account after a sign-in, sign-out or profile edit. */
  setAccount: (account: Account | null) => void
}

const SiteContext = createContext<SiteValue | null>(null)

export function SiteProvider({ bootstrap, children }: { bootstrap: SiteBootstrap; children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(bootstrap.account)
  const value = useMemo<SiteValue>(
    () => ({ config: bootstrap.config, account, setAccount }),
    [bootstrap.config, account],
  )
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>
}

export function useSite(): SiteValue {
  const value = useContext(SiteContext)
  if (value === null) throw new Error('useSite must be used inside <SiteProvider>')
  return value
}
