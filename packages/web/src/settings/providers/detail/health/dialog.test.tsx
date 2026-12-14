import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { useState } from 'react'
import type { Api } from '@infinia/v2-client'
import type { Model, TestResult } from '@infinia/v2-protocol'
import { DialogHost } from '@infinia/v2-ui'

import { initI18n } from '../../../../i18n/index.js'
import { ModelCheckDialog } from './dialog.js'
import { useModelHealthCheck } from './use-health-check.js'

/**
 * The 检查模型 dialog (specs/web R69, card C10; adapted subset of Cherry
 * Studio `ModelCheckDialog`/`ModelCheckStatus` behaviour): one row per model
 * with the status dot, latency and error text per status; 检查全部/停止 and
 * the live progress; closing keeps the session results.
 */

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface ParkedProbe {
  request: { modelId?: string | undefined; signal?: AbortSignal | undefined }
  resolve(result: TestResult): void
}

/** The client method's contract is the PARSED `TestResult`; aborts reject. */
function deferredTestApi(): { api: Api; probes: ParkedProbe[] } {
  const probes: ParkedProbe[] = []
  const testProvider = vi.fn(
    (_providerId: string, body: { modelId?: string }, options: { signal?: AbortSignal }) => {
      const slot = deferred<TestResult>()
      probes.push({
        request: { modelId: body?.modelId, signal: options?.signal },
        resolve: (result) => {
          slot.resolve(result)
        },
      })
      options?.signal?.addEventListener(
        'abort',
        () => {
          slot.reject(new DOMException('The operation was aborted.', 'AbortError'))
        },
        { once: true },
      )
      return slot.promise
    },
  )
  return { api: { providers: { testProvider } } as unknown as Api, probes }
}

const MODELS: Model[] = [
  { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096 },
  { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-c', providerId: 'p_1', label: 'Model C', contextWindow: 4096, maxOutput: 1024 },
]

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

/**
 * Fixture owning the health hook (the state lives ABOVE the dialog, so a
 * close/reopen cycle must not clear it) with an open/close toggle.
 */
function HealthFixture({ api, open: initialOpen, onClose }: { api: Api; open: boolean; onClose(): void }): ReactNode {
  const health = useModelHealthCheck('p_1', api)
  const [open, setOpen] = useState(initialOpen)
  return (
    <DialogHost>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
      >
        reopen
      </button>
      <ModelCheckDialog
        open={open}
        onClose={() => {
          setOpen(false)
          onClose()
        }}
        models={MODELS}
        health={health}
      />
    </DialogHost>
  )
}

function dialogScope(): HTMLElement {
  const dialogs = document.querySelectorAll('[data-part="model-check-dialog"]')
  return dialogs[dialogs.length - 1] as HTMLElement
}

function rowOf(scope: HTMLElement, modelId: string): HTMLElement {
  return scope.querySelector(`[data-part="model-check-row"][data-model="${modelId}"]`) as HTMLElement
}

describe('ModelCheckDialog (R69, card C10)', () => {
  it('renders one row per model; unchecked rows carry no dot yet', async () => {
    const { api } = deferredTestApi()
    render(<HealthFixture api={api} open onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: '检查模型' })
    for (const model of MODELS) {
      const row = rowOf(dialog, model.id)
      expect(row).toBeTruthy()
      expect(within(row).getByText(model.label)).toBeTruthy()
      expect(row.querySelector('[data-part="model-health-dot"]')).toBeNull()
    }
    expect(within(dialog).getByRole('button', { name: '检查全部' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '关闭' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: '停止' })).toBeNull()
  })

  it('live progress and per-status rows: checking dot, ok latency, error text (E144)', async () => {
    const { api, probes } = deferredTestApi()
    render(<HealthFixture api={api} open onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: '检查模型' })
    fireEvent.click(within(dialog).getByRole('button', { name: '检查全部' }))
    // All three rows flip to checking with a neutral dot; progress 0 / 3.
    await waitFor(() => expect(probes).toHaveLength(3))
    expect(within(dialog).getByText('0 / 3')).toBeTruthy()
    for (const model of MODELS) {
      expect(rowOf(dialog, model.id).querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('checking')
    }
    // 检查全部 is disabled while running; 停止 is present.
    expect((within(dialog).getByRole('button', { name: '检查全部' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByRole('button', { name: '停止' })).toBeTruthy()

    probes.find((probe) => probe.request.modelId === 'm-b')!.resolve({ ok: true, latencyMs: 12, modelId: 'm-b' })
    await waitFor(() => expect(within(dialog).getByText('1 / 3')).toBeTruthy())
    const okRow = rowOf(dialog, 'm-b')
    expect(okRow.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('ok')
    expect(within(okRow).getByText('12 ms')).toBeTruthy()

    probes
      .find((probe) => probe.request.modelId === 'm-c')!
      .resolve({ ok: false, modelId: 'm-c', error: { code: 'UPSTREAM_AUTH_FAILED', message: 'Incorrect API key provided' } })
    await waitFor(() => expect(within(dialog).getByText('Incorrect API key provided')).toBeTruthy())
    const errorRow = rowOf(dialog, 'm-c')
    expect(errorRow.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('error')
  })

  it('停止 keeps finished rows and reverts unresolved ones; 关闭 keeps the results (E145)', async () => {
    const { api, probes } = deferredTestApi()
    const onClose = vi.fn()
    render(<HealthFixture api={api} open onClose={onClose} />)
    const dialog = await screen.findByRole('dialog', { name: '检查模型' })
    fireEvent.click(within(dialog).getByRole('button', { name: '检查全部' }))
    await waitFor(() => expect(probes).toHaveLength(3))
    probes.find((probe) => probe.request.modelId === 'm-b')!.resolve({ ok: true, latencyMs: 12, modelId: 'm-b' })
    await waitFor(() => expect(within(dialog).getByText('1 / 3')).toBeTruthy())

    fireEvent.click(within(dialog).getByRole('button', { name: '停止' }))
    // The parked probes were aborted; m-b keeps its result.
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '检查全部' })).toBeTruthy())
    expect(probes.filter((probe) => probe.request.signal?.aborted)).toHaveLength(3)
    const okRow = rowOf(dialog, 'm-b')
    expect(okRow.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('ok')
    expect(within(okRow).getByText('12 ms')).toBeTruthy()

    // 关闭 keeps the results for the session: reopen shows m-b still ok.
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'reopen' }))
    const reopened = await screen.findByRole('dialog', { name: '检查模型' })
    const again = rowOf(reopened, 'm-b')
    expect(again.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('ok')
    expect(within(again).getByText('12 ms')).toBeTruthy()
  })
})
