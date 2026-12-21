import { describe, expect, it } from 'vitest'

import { FakeStorePort } from '@infinia/v2-protocol'

import { MailStore, MAIL_ARCHIVE_KEY, MAIL_ACCOUNTS_KEY } from './email-store.js'

/**
 * The `MailStore` (specs/mail 与来源实现的差异 first bullet): one JSON document
 * per collection under the host key-value store. A missing or wrong-shaped
 * value reads as the fallback and never throws; `update` serialises
 * read-modify-write per key so two concurrent updates never interleave.
 */

type AccountsDoc = {
  accounts: Array<{ id: string; email: string }>
}

const EMPTY: AccountsDoc = { accounts: [] }

describe('MailStore', () => {
  it('reads a missing key as the fallback', async () => {
    const store = new MailStore(new FakeStorePort())
    expect(await store.read<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY)).toEqual(EMPTY)
  })

  it('reads an unparsable (wrong-shaped) value as the fallback, never throwing', async () => {
    const fake = new FakeStorePort()
    await fake.set(MAIL_ACCOUNTS_KEY, 'not-an-object')
    const store = new MailStore(fake)
    expect(await store.read<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY)).toEqual(EMPTY)
    await fake.set(MAIL_ARCHIVE_KEY, [1, 2])
    expect(await store.read<AccountsDoc>(MAIL_ARCHIVE_KEY, EMPTY)).toEqual(EMPTY)
  })

  it('writes and reads back a document', async () => {
    const fake = new FakeStorePort()
    const store = new MailStore(fake)
    const document: AccountsDoc = { accounts: [{ id: 'a1', email: 'a@x.com' }] }
    await store.write(MAIL_ACCOUNTS_KEY, document)
    expect(await store.read<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY)).toEqual(document)
    expect(await fake.get(MAIL_ACCOUNTS_KEY)).toEqual(document)
  })

  it('update reads, mutates and writes', async () => {
    const store = new MailStore(new FakeStorePort())
    const next = await store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, (current) => ({
      accounts: [...current.accounts, { id: 'a1', email: 'a@x.com' }],
    }))
    expect(next.accounts).toHaveLength(1)
    expect(await store.read<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY)).toEqual(next)
  })

  it('never interleaves two updates of the same key', async () => {
    const store = new MailStore(new FakeStorePort())
    const [first, second] = await Promise.all([
      store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { accounts: [...current.accounts, { id: 'a1', email: 'a@x.com' }] }
      }),
      store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, (current) => ({
        accounts: [...current.accounts, { id: 'a2', email: 'b@x.com' }],
      })),
    ])
    // Whatever order they ran in, the second saw the first's write.
    expect(first.accounts).toHaveLength(1)
    expect(second.accounts).toHaveLength(2)
    expect(await store.read<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY)).toEqual(second)
  })

  it('serialises updates across MailStore instances over the same StorePort', async () => {
    // The server builds a fresh MailStore per call; the atomic send claim
    // (specs/mail R21) rides this.
    const fake = new FakeStorePort()
    const first = new MailStore(fake)
    const second = new MailStore(fake)
    const [left, right] = await Promise.all([
      first.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { accounts: [...current.accounts, { id: 'a1', email: 'a@x.com' }] }
      }),
      second.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, (current) => ({
        accounts: [...current.accounts, { id: 'a2', email: 'b@x.com' }],
      })),
    ])
    expect(left.accounts).toHaveLength(1)
    expect(right.accounts).toHaveLength(2)
    expect(await fake.get(MAIL_ACCOUNTS_KEY)).toEqual(right)
  })

  it('lets updates of different keys run concurrently', async () => {
    const store = new MailStore(new FakeStorePort())
    let firstStarted = false
    let firstFinished = false
    const first = store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, async () => {
      firstStarted = true
      await new Promise((resolve) => setTimeout(resolve, 20))
      firstFinished = true
      return EMPTY
    })
    const second = store.update<AccountsDoc>(MAIL_ARCHIVE_KEY, EMPTY, () => {
      expect(firstStarted).toBe(true)
      expect(firstFinished).toBe(false) // different key: not blocked behind the first
      return EMPTY
    })
    await Promise.all([first, second])
  })

  it('a failing update rejects but does not poison later updates of the key', async () => {
    const store = new MailStore(new FakeStorePort())
    await expect(
      store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    const next = await store.update<AccountsDoc>(MAIL_ACCOUNTS_KEY, EMPTY, (current) => ({
      accounts: [...current.accounts, { id: 'a1', email: 'a@x.com' }],
    }))
    expect(next.accounts).toHaveLength(1)
  })
})
