import { render, type RenderOptions } from '@testing-library/react'
import { vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { MailPopoverFrame } from './ui/Popover.js'

/** Renders inside the popover frame the App shell provides — the Select/Chips/Popover
 * primitives portal into `.ml-layer` and require that ancestor. Test support only; the
 * stylesheet class test excludes this file. */
export function renderInFrame(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>): { frame: HTMLElement } & ReturnType<typeof render> {
  let frame: HTMLElement | null = null
  const view = render(ui, {
    ...options,
    wrapper: ({ children }: { children: ReactNode }) => (
      <div
        ref={node => {
          frame = node
        }}
      >
        <MailPopoverFrame>{children}</MailPopoverFrame>
      </div>
    ),
  })
  return { frame: frame as unknown as HTMLElement, ...view }
}

import type { BridgeClient } from './bridge/client.js'
import type { ToolResult } from './bridge/result.js'

export function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, data }
}

export const ACCOUNTS = [
  { id: 'a1', email: 'one@x.com', isDefault: true },
  { id: 'a2', email: 'two@x.com', isDefault: false },
]

/** A full BridgeClient fake: every method a vi.fn resolving to an empty success. */
export function makeBridge(overrides: Partial<BridgeClient> = {}): BridgeClient {
  return {
    ready: true,
    locale: 'zh',
    theme: 'light',
    initial: null,
    canPickPath: false,
    pickPath: vi.fn(() => Promise.resolve(null)),
    accountList: vi.fn(() => Promise.resolve(ok({ accounts: [] }))),
    accountSave: vi.fn(() => Promise.resolve(ok({}))),
    accountDelete: vi.fn(() => Promise.resolve(ok({}))),
    accountSetDefault: vi.fn(() => Promise.resolve(ok({}))),
    accountTestSmtp: vi.fn(() => Promise.resolve(ok({}))),
    accountTestImap: vi.fn(() => Promise.resolve(ok({}))),
    contactsQuery: vi.fn(() => Promise.resolve(ok({ contacts: [{ id: 'c1', email: 'carol@x.com', nickname: 'Carol', notes: '', tagIds: [] }] }))),
    contactSave: vi.fn(() => Promise.resolve(ok({}))),
    contactDelete: vi.fn(() => Promise.resolve(ok({}))),
    tagsList: vi.fn(() => Promise.resolve(ok({ tags: [{ id: 't1', name: 'VIP' }, { id: 't2', name: 'Customer' }] }))),
    tagSave: vi.fn(() => Promise.resolve(ok({}))),
    tagDelete: vi.fn(() => Promise.resolve(ok({}))),
    tagsAssign: vi.fn(() => Promise.resolve(ok({}))),
    contactsImportPreview: vi.fn(() => Promise.resolve(ok({}))),
    contactsImportCommit: vi.fn(() => Promise.resolve(ok({}))),
    batchPreview: vi.fn(() => Promise.resolve(ok({ messages: [], ignoredFiles: [], skippedTags: [], messageCount: 0 }))),
    sendPrepare: vi.fn(() =>
      Promise.resolve(
        ok({
          confirmationId: 'cf-1',
          expiresAt: '2026-12-21T07:30:00.000Z',
          confirmationRequired: true,
          summary: [
            { group: null, label: 'account', value: 'a1' },
            { group: 'Message 1', label: 'to', value: 'carol@x.com' },
          ],
          messageCount: 1,
        }),
      ),
    ),
    sendConfirm: vi.fn(() => Promise.resolve(ok({ confirmationId: 'cf-1', status: 'COMPLETED', sentCount: 1, totalCount: 1, succeeded: 1, failed: 0 }))),
    sendReject: vi.fn(() => Promise.resolve(ok({ confirmationId: 'cf-1', status: 'REJECTED', sentCount: 0, totalCount: 1 }))),
    sendStatus: vi.fn(() => Promise.resolve(ok({ confirmationId: 'cf-1', status: 'SENDING', sentCount: 0, totalCount: 1 }))),
    recordsQuery: vi.fn(() => Promise.resolve(ok({ tasks: [], messages: [] }))),
    imapFolders: vi.fn(() => Promise.resolve(ok({ folders: ['INBOX'] }))),
    archiveStart: vi.fn(() => Promise.resolve(ok({ jobId: 'j1' }))),
    archiveStatus: vi.fn(() => Promise.resolve(ok({ jobId: 'j1', status: 'DONE', done: true, logs: [], cursor: 0 }))),
    archiveCancel: vi.fn(() => Promise.resolve(ok({ jobId: 'j1' }))),
    archiveQuery: vi.fn(() => Promise.resolve(ok({ messages: [] }))),
    archiveDetail: vi.fn(() => Promise.resolve(ok({}))),
    tellAssistant: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as BridgeClient
}
