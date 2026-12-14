// Card F1.2 item 4 (hosting F1.4 at the app root): DialogHost and ToastHost
// are mounted inside AppProviders, so a probe component resolves useDialog /
// useToast without a developer error and both hosts actually render.
import { fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { useDialog, useToast } from '@infinia/v2-ui'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../i18n/index.js'
import { AppProviders } from './App.js'

function Probe() {
  const toast = useToast()
  const dialog = useDialog()
  const [answer, setAnswer] = useState<boolean | null>(null)
  return (
    <div>
      <button onClick={() => toast.info('已保存')} type="button">
        toast
      </button>
      <button
        onClick={() => {
          void dialog
            .confirm({ cancelLabel: '取消', confirmLabel: '确定', message: '确定吗？', title: '确认' })
            .then(setAnswer)
        }}
        type="button"
      >
        ask
      </button>
      <span data-testid="answer">{answer === null ? '未答' : answer ? '是' : '否'}</span>
    </div>
  )
}

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('AppProviders hosts', () => {
  it('renders the toast host and shows a toast from useToast', () => {
    render(
      <AppProviders api={undefined} platform={undefined}>
        <Probe />
      </AppProviders>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'toast' }))
    expect(screen.getByText('已保存')).toBeTruthy()
    // The close button's accessible name is i18n-owned (app.common.close).
    expect(screen.getByRole('button', { name: '关闭' })).toBeTruthy()
  })

  it('renders the dialog host and resolves a confirm from useDialog', async () => {
    render(
      <AppProviders api={undefined} platform={undefined}>
        <Probe />
      </AppProviders>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'ask' }))
    expect(await screen.findByText('确定吗？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('是')
    })
  })
})
