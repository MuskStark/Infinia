/*
 * fetchAllSessions (X-V real-render fix, 2026-12-16): the server pages
 * GET /sessions (specs/http route table: default 50, `?cursor=`), and the
 * list-bar query used to take only the first page — sessions past page one
 * never reached the sidebar (R164's 全量列表 premise, R165's 120-row
 * sidebar threshold were unreachable in a real host). The fetcher follows
 * `nextCursor` until the envelope is exhausted and folds every page into
 * ONE SessionList, preserving order; the `archived: true` flag rides every
 * page request (the 已归档 filter works locally on the full list).
 */
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '@infinia/v2-client'
import type { Session, SessionList } from '@infinia/v2-protocol'

import { fetchAllSessions } from './queries.js'

function sessionOf(id: string): Session {
  return {
    id,
    title: id,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    pinned: false,
    archived: false,
    status: 'idle',
    projectId: null,
    model: null,
    sandbox: 'workspace-write',
  } as unknown as Session
}

function envelopeOf(items: Session[], nextCursor: string | null): SessionList {
  return { items, nextCursor }
}

function apiOf(pages: SessionList[]): { api: Api; calls: Array<{ cursor: string | undefined; archived: boolean | undefined }> } {
  const calls: Array<{ cursor: string | undefined; archived: boolean | undefined }> = []
  const api = {
    sessions: {
      listSessions: vi.fn((params: { archived?: boolean; cursor?: string }, _options?: { signal?: AbortSignal }) => {
        calls.push({ cursor: params.cursor, archived: params.archived })
        const index = calls.length - 1
        if (index >= pages.length) throw new Error('fetched past the fixture pages')
        return Promise.resolve(pages[index]!)
      }),
    },
  } as unknown as Api
  return { api, calls }
}

describe('fetchAllSessions (the list-bar pagination fix)', () => {
  it('follows nextCursor and folds every page in order', async () => {
    const { api, calls } = apiOf([
      envelopeOf([sessionOf('s_1'), sessionOf('s_2')], 'c_1'),
      envelopeOf([sessionOf('s_3')], 'c_2'),
      envelopeOf([], null),
    ])
    const list = await fetchAllSessions(api, new AbortController().signal)
    expect(list.items.map((session) => session.id)).toEqual(['s_1', 's_2', 's_3'])
    expect(list.nextCursor).toBeNull()
    expect(calls.map((call) => call.cursor)).toEqual([undefined, 'c_1', 'c_2'])
  })

  it('requests every page with archived: true (R29)', async () => {
    const { api, calls } = apiOf([envelopeOf([sessionOf('s_1')], null)])
    await fetchAllSessions(api, new AbortController().signal)
    expect(calls).toEqual([{ cursor: undefined, archived: true }])
  })

  it('stops after the page cap even against a looping cursor', async () => {
    const looping = envelopeOf([sessionOf('s_loop')], 'same')
    const { api, calls } = apiOf([])
    let index = 0
    ;(api.sessions.listSessions as ReturnType<typeof vi.fn>).mockImplementation(() => {
      index += 1
      return Promise.resolve(looping)
    })
    const list = await fetchAllSessions(api, new AbortController().signal)
    expect(index).toBe(100)
    expect(list.items).toHaveLength(100)
    expect(list.nextCursor).toBe('same')
    expect(calls.length).toBe(0)
  })

  it('a single-page list is returned untouched', async () => {
    const single = envelopeOf([sessionOf('s_a'), sessionOf('s_b')], null)
    const { api } = apiOf([single])
    const list = await fetchAllSessions(api, new AbortController().signal)
    expect(list).toBe(single)
  })
})
