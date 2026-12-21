import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { useApp } from '@modelcontextprotocol/ext-apps/react'
import type { App } from '@modelcontextprotocol/ext-apps'
import { APP_INFO, createAppBridgeClient } from './bridge/real.js'
import { MailBridgeProvider } from './bridge/react.js'
import { dictionary } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import { asAccount, type AccountView } from './types.js'
import { Alert } from './ui/Icons.js'
import { MailPopoverFrame } from './ui/Popover.js'
import { AccountsTab } from './tabs/AccountsTab.js'
import { ArchiveTab } from './tabs/ArchiveTab.js'
import { BatchTab } from './tabs/BatchTab.js'
import { ComposeTab } from './tabs/ComposeTab.js'
import { ContactsTab } from './tabs/ContactsTab.js'
import { RecordsTab } from './tabs/RecordsTab.js'
import { defaultStore } from './draft.js'

/** The six tabs in the fixed order of R32; the default is compose. */
export const TAB_IDS = ['compose', 'batch', 'contacts', 'archive', 'records', 'accounts'] as const
export type TabId = (typeof TAB_IDS)[number]

const TAB_LABEL_KEYS: Record<TabId, keyof Dictionary> = {
  compose: 'nav.compose',
  batch: 'nav.batch',
  contacts: 'nav.contacts',
  archive: 'nav.archive',
  records: 'nav.records',
  accounts: 'nav.accounts',
}

export function MailApp(): ReactNode {
  const [, force] = useReducer((count: number) => count + 1, 0)
  const [client] = useState(() => createAppBridgeClient(force))
  const [store] = useState(() => defaultStore())
  const [tab, setTab] = useState<TabId>('compose')
  const [accounts, setAccounts] = useState<AccountView[]>([])
  const { app, isConnected, error } = useApp({
    appInfo: APP_INFO,
    capabilities: {},
    onAppCreated: (instance: App) => {
      client.attach(instance)
    },
  })

  useEffect(() => {
    if (isConnected && app !== null) client.markConnected()
  }, [app, isConnected, client])

  // The palette switches on data-theme and defaults to light.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', client.theme)
    document.documentElement.lang = client.locale === 'en' ? 'en' : 'zh-CN'
  })

  const dict = dictionary(client.locale)

  async function reloadAccounts(): Promise<void> {
    const answer = await client.accountList()
    if (!answer.ok) return
    const list = Array.isArray(answer.data['accounts']) ? answer.data['accounts'] : []
    setAccounts(list.filter(v => typeof v === 'object' && v !== null).map(asAccount))
  }

  // Accounts load once after the handshake; a later locale flip re-renders for free.
  useEffect(() => {
    if (!client.ready) return
    void reloadAccounts()
  }, [client.ready])

  if (error !== null) {
    return (
      <main className="ml">
        <div className="ml-body">
          <p className="ml-alert" role="alert">
            <Alert />
            <span>{dict['errors.unknown']}</span>
          </p>
        </div>
      </main>
    )
  }

  if (!client.ready) {
    return (
      <main className="ml">
        <div className="ml-body">
          <p className="ml-empty">{dict['common.loading']}</p>
        </div>
      </main>
    )
  }

  return (
    <MailBridgeProvider client={client}>
      <main className="ml">
        <div className="ml-tabs" role="tablist" aria-label={dict['app.title']}>
          {TAB_IDS.map(id => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ml-tab${tab === id ? ' is-on' : ''}`} onClick={() => setTab(id)}>
              {dict[TAB_LABEL_KEYS[id]]}
            </button>
          ))}
        </div>
        <MailPopoverFrame>
          <div className="ml-body" role="tabpanel">
            {tab === 'compose' && <ComposeTab accounts={accounts} dict={dict} closeLabel={dict['common.close']} store={store} />}
            {tab === 'batch' && <BatchTab accounts={accounts} dict={dict} closeLabel={dict['common.close']} />}
            {tab === 'contacts' && <ContactsTab dict={dict} closeLabel={dict['common.close']} />}
            {tab === 'archive' && <ArchiveTab accounts={accounts} dict={dict} closeLabel={dict['common.close']} />}
            {tab === 'records' && <RecordsTab dict={dict} />}
            {tab === 'accounts' && <AccountsTab accounts={accounts} dict={dict} closeLabel={dict['common.close']} reload={reloadAccounts} />}
          </div>
        </MailPopoverFrame>
      </main>
    </MailBridgeProvider>
  )
}
