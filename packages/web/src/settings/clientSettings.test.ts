// Unit coverage for the F4.8/F4.9 `client`-group settings helpers: strict
// parsing of the flat keys (malformed values read back as unset) and the
// wholesale-replace save discipline — patchClientKeys re-reads the document
// and carries the sibling keys (including keys from other consumers, like
// the retired tab payload the R104 app no longer reads) into the PATCH.
import { describe, expect, it } from 'vitest'

import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import {
  CLIENT_KEYS,
  parseBoolean,
  parseClientPreferences,
  parseLaunchBehavior,
  parseSendKey,
  parseShortcutBindings,
  patchClientKeys,
} from './clientSettings.js'

/** A sibling key another consumer owns — patchClientKeys must never drop it. */
const RETIRED_TABS_KEY = 'tabs'

const DOC = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {
    [CLIENT_KEYS.launchBehavior]: 'home',
    [CLIENT_KEYS.sendKey]: 'modEnter',
    [CLIENT_KEYS.defaultWorkspaceDir]: '/w',
    [CLIENT_KEYS.notifyApproval]: false,
    [CLIENT_KEYS.notifyRunFailed]: 'yes', // malformed → null
    [CLIENT_KEYS.shortcutBindings]: { palette: 'j', bogus: 42 },
    // Stale payload written by the removed (R104) tab persistence — the app
    // no longer reads it, but the wholesale merge must still keep it.
    [RETIRED_TABS_KEY]: { version: 1, tabs: [], activeId: null },
  },
  system: { dataDir: '/data', version: '1' },
}

function apiOf(
  doc: Record<string, unknown>,
  requests: RecordedRequest[],
): ReturnType<typeof createFakeApi>['api'] {
  // Stateful fake: PATCH merges into the stored client group, like the real
  // server — the merge-contract checks read back the patched document.
  const client: Record<string, unknown> = { ...((doc.client as Record<string, unknown>) ?? {}) }
  return createFakeApi((request) => {
    requests.push(request)
    if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
      Object.assign(client, JSON.parse(request.bodyText ?? '{}').client as Record<string, unknown>)
    }
    return jsonResponse(200, { ...doc, client: { ...client } })
  }).api
}

describe('client preference parsing', () => {
  it('parses the well-formed keys and reports malformed ones as unset', () => {
    const prefs = parseClientPreferences(DOC.client)
    expect(prefs.launchBehavior).toBe('home')
    expect(prefs.sendKey).toBe('modEnter')
    expect(prefs.defaultWorkspaceDir).toBe('/w')
    expect(prefs.notifyApproval).toBe(false)
    expect(prefs.notifyRunFailed).toBeNull()
    expect(prefs.shortcutBindings).toEqual({ palette: 'j' })
  })

  it('scalars reject anything outside their unions', () => {
    expect(parseLaunchBehavior('reopen')).toBe('reopen')
    expect(parseLaunchBehavior('both')).toBeNull()
    expect(parseSendKey('enter')).toBe('enter')
    expect(parseSendKey('shift')).toBeNull()
    expect(parseBoolean(true)).toBe(true)
    expect(parseBoolean(1)).toBeNull()
  })

  it('parseShortcutBindings keeps only known action ids with string keys', () => {
    expect(parseShortcutBindings({ palette: 'p', unknown: 'q', search: 5 })).toEqual({ palette: 'p' })
  })
})

describe('patchClientKeys', () => {
  it('merges the new keys over a fresh read so sibling keys survive the PATCH', async () => {
    const requests: RecordedRequest[] = []
    const api = apiOf(DOC, requests)
    await patchClientKeys(api, { [CLIENT_KEYS.sendKey]: 'enter' })
    expect(requests).toHaveLength(2)
    expect(requests[0]!.method).toBe('GET')
    const patch = requests[1]!
    expect(patch.method).toBe('PATCH')
    const body = JSON.parse(patch.bodyText ?? '{}')
    expect(body.client[CLIENT_KEYS.sendKey]).toBe('enter')
    expect(body.client[CLIENT_KEYS.launchBehavior]).toBe('home')
    expect(body.client[RETIRED_TABS_KEY]).toEqual({ version: 1, tabs: [], activeId: null })
  })

  it('keeps keys written by another consumer between the read and the write', async () => {
    // The real server merges PATCHes; this fake replays the interleaving the
    // old tab persistence produced: another consumer PATCHes the group after
    // patchClientKeys read it — the next save still carries that key.
    const requests: RecordedRequest[] = []
    const api = apiOf(DOC, requests)
    await patchClientKeys(api, { [CLIENT_KEYS.sendKey]: 'enter' })
    await patchClientKeys(api, { [RETIRED_TABS_KEY]: { version: 2 } })
    const lastBody = JSON.parse(requests[requests.length - 1]!.bodyText ?? '{}')
    expect(lastBody.client[CLIENT_KEYS.sendKey]).toBe('enter')
    expect(lastBody.client[RETIRED_TABS_KEY]).toEqual({ version: 2 })
  })
})
