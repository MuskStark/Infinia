/*
 * The shared cloud-service fields (specs/store R1; specs/web R134 / R136 —
 * card R10): the patch carries only what changed, a refusal lands under the
 * field it names, the server's English message never reaches the page, and
 * the folded key area opens on its own when keys are configured.
 */
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ToastHost } from '@infinia/v2-ui'
import type { StoreConfig } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { initI18n } from '../../i18n/index.js'
import { createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import {
  draftOf,
  type SaveStoreConfigResult,
  patchOf,
  StoreConfigFields,
  type StoreConfigDraft,
  useSaveStoreConfig,
} from './StoreConfigFields.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

const SAVED: StoreConfig = { url: '', storeKey: '', allowPrivate: false }
const KEYS = '{"k1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'
const URL_ERROR = '请输入形如 https://example.com 的地址，不带路径。'

function renderWithApi(ui: ReactNode, handler: FetchHandler = () => jsonResponse(500, {})) {
  const { api, requests } = createFakeApi(handler)
  render(
    <ToastHost labels={{ close: '关闭' }}>
      <ApiProvider api={api}>{ui}</ApiProvider>
    </ToastHost>,
  )
  return { requests }
}

/** The one alert line under `selector`, asserted to exist and carry `text`. */
function expectAlert(selector: string, text: string | RegExp): void {
  const line = document.querySelector(selector)
  expect(line).not.toBeNull()
  expect(line?.getAttribute('role')).toBe('alert')
  if (typeof text === 'string') expect(line?.textContent).toBe(text)
  else expect(line?.textContent ?? '').toMatch(text)
}

describe('patchOf', () => {
  it('sends nothing for an unchanged draft and only the changed fields otherwise', () => {
    expect(patchOf(draftOf(SAVED), SAVED)).toBeNull()
    expect(patchOf({ ...draftOf(SAVED), allowPrivate: true }, SAVED)).toEqual({ allowPrivate: true })
    expect(patchOf({ ...draftOf(SAVED), url: 'http://127.0.0.1:24180' }, SAVED)).toEqual({ url: 'http://127.0.0.1:24180' })
    expect(patchOf({ url: 'http://10.0.0.2:9000', storeKey: KEYS, allowPrivate: true }, SAVED)).toEqual({
      url: 'http://10.0.0.2:9000',
      storeKey: KEYS,
      allowPrivate: true,
    })
  })
})

describe('StoreConfigFields', () => {
  it('renders the three fields with the configured copy', () => {
    renderWithApi(<StoreConfigFields value={draftOf(SAVED)} onChange={() => {}} />)
    const url = screen.getByLabelText('服务器地址')
    expect(url.getAttribute('placeholder')).toBe('留空使用官方服务')
    expect(screen.getByLabelText('允许连接内网地址').getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('仅用于自托管与开发')).toBeDefined()
    // Empty keys = the built-in default: the area starts folded behind a visible control.
    expect(screen.getByRole('button', { name: '商店公钥 展开' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('textbox', { name: '商店公钥' })).toBeNull()
  })

  it('opens the key area on demand and when keys are configured', () => {
    const seen: StoreConfigDraft[] = []
    renderWithApi(<StoreConfigFields value={{ ...draftOf(SAVED), storeKey: KEYS }} onChange={(next) => seen.push(next)} />)
    const area = screen.getByRole('textbox', { name: '商店公钥' })
    expect((area as HTMLTextAreaElement).value).toBe(KEYS)
    fireEvent.change(area, { target: { value: '{"k2":' } })
    expect(seen.at(-1)?.storeKey).toBe('{"k2":')

    cleanup()
    renderWithApi(<StoreConfigFields value={draftOf(SAVED)} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '商店公钥 展开' }))
    expect(screen.getByRole('textbox', { name: '商店公钥' })).toBeDefined()
    expect(screen.getByRole('button', { name: '商店公钥 收起' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('hands the edited fields back and shows a refusal under the field it names', () => {
    const seen: StoreConfigDraft[] = []
    renderWithApi(
      <StoreConfigFields
        value={{ ...draftOf(SAVED), url: 'nope' }}
        onChange={(next) => seen.push(next)}
        errors={{ url: URL_ERROR, form: '保存失败。' }}
      />,
    )
    const url = screen.getByLabelText('服务器地址')
    expect(url.getAttribute('aria-invalid')).toBe('true')
    expectAlert('[data-part="store-config-error-url"]', URL_ERROR)
    expectAlert('[data-part="store-config-error-form"]', '保存失败。')

    fireEvent.change(url, { target: { value: 'http://127.0.0.1:24180' } })
    fireEvent.click(screen.getByLabelText('允许连接内网地址'))
    expect(seen.map((draft) => [draft.url, draft.allowPrivate])).toEqual([
      ['http://127.0.0.1:24180', false],
      ['nope', true],
    ])
  })
})

describe('useSaveStoreConfig', () => {
  let result: SaveStoreConfigResult | undefined

  /** A save button beside the fields, both on the one hook — as the two surfaces use it. */
  function Harness({ draft }: { draft: StoreConfigDraft }) {
    const { errors, saving, save } = useSaveStoreConfig()
    return (
      <>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            void save(draft, SAVED).then((outcome) => {
              result = outcome
            })
          }}
        >
          {saving ? '保存中' : '保存'}
        </button>
        <StoreConfigFields value={draft} onChange={() => {}} errors={errors} />
      </>
    )
  }

  it('sends only the changed fields, toasts, and answers with the saved configuration', async () => {
    const saved: StoreConfig = { url: 'http://127.0.0.1:24180', storeKey: '', allowPrivate: true }
    const { requests } = renderWithApi(
      <Harness draft={{ ...draftOf(SAVED), url: saved.url, allowPrivate: true }} />,
      (request) => {
        if (request.method === 'PATCH' && request.url.pathname === '/api/v1/store/config') return jsonResponse(200, saved)
        return jsonResponse(500, {})
      },
    )
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect((await screen.findByText('商店设置已保存')).tagName).not.toBe('')
    await waitFor(() => expect(result).toEqual({ kind: 'saved', config: saved }))
    const request: RecordedRequest | undefined = requests[0]
    expect(request?.method).toBe('PATCH')
    expect(request?.url.pathname).toBe('/api/v1/store/config')
    expect(JSON.parse(request?.bodyText ?? 'null')).toEqual({ url: 'http://127.0.0.1:24180', allowPrivate: true })
    // The attempt started from clean lines.
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })

  it('names an invalid field under the field, and anything else above the form', async () => {
    const refused: Array<[StoreConfigDraft, number, string, string]> = [
      [
        { ...draftOf(SAVED), url: 'nope' },
        400,
        JSON.stringify({ code: 'INVALID_BODY', message: 'body/url must match "refine"', details: { path: 'url' } }),
        '[data-part="store-config-error-url"]',
      ],
      [
        { ...draftOf(SAVED), storeKey: 'not json' },
        400,
        JSON.stringify({ code: 'INVALID_BODY', message: 'body/storeKey must match "refine"', details: { path: 'storeKey' } }),
        '[data-part="store-config-error-store-key"]',
      ],
      [
        { ...draftOf(SAVED), allowPrivate: true },
        502,
        JSON.stringify({ code: 'UPSTREAM_STORE_FAILED', message: 'store unreachable' }),
        '[data-part="store-config-error-form"]',
      ],
    ]
    for (const [draft, status, errorText, selector] of refused) {
      result = undefined
      cleanup()
      renderWithApi(<Harness draft={draft} />, () => jsonResponse(status, { error: JSON.parse(errorText) }))
      fireEvent.click(screen.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(result).toEqual({ kind: 'refused' }))
      expectAlert(selector, /请输入|保存失败/)
      // The server's English developer message stays on the server.
      expect(document.body.textContent).not.toContain(String((JSON.parse(errorText) as { message: string }).message))
    }
  })

  it('sends nothing when the draft matches the saved configuration', async () => {
    const { requests } = renderWithApi(<Harness draft={draftOf(SAVED)} />)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(result).toEqual({ kind: 'unchanged' }))
    expect(requests).toHaveLength(0)
  })
})
