/*
 * Card F1.4 tests for the Promise-style dialog host. They exercise the
 * behaviour the card pins: confirm resolves true on confirm and false on
 * cancel / Esc; prompt honors its default value and keeps the dialog open on
 * validation failure; focus enters the dialog and returns to the trigger;
 * concurrent requests queue; useDialog throws without a provider.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { DialogHost, useDialog, type DialogApi } from './dialog.js'

afterEach(cleanup)

const CONFIRM_OPTIONS = {
  title: '清空会话',
  message: '消息与操作流水将被移除。',
  confirmLabel: '清空',
  cancelLabel: '再想想'
}

/** Mounts a button that starts a dialog promise and reports how it settled. */
function Trigger({ label, run }: { label: string; run: (api: DialogApi) => Promise<unknown> }) {
  const dialog = useDialog()
  const [result, setResult] = useState('idle')
  const start = () => {
    run(dialog).then(
      (value) => setResult(`resolved:${String(value)}`),
      (error: unknown) => setResult(`rejected:${String(error)}`)
    )
  }
  return (
    <div>
      <button onClick={start} type="button">
        {label}
      </button>
      <output>{result}</output>
    </div>
  )
}

/**
 * Flushes the exit-animation bookkeeping: Radix's focus scope fires its
 * unmount event one macrotask after the closing state flips, and the settled
 * promise resolves in microtasks before that.
 */
async function flushDialogClose(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  })
}

describe('useDialog confirm', () => {
  it('resolves true when the confirm button is clicked', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.confirm(CONFIRM_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    expect(screen.getByRole('dialog', { name: '清空会话' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    await flushDialogClose()
    expect(screen.getByText('resolved:true')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('resolves false when the cancel button is clicked', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.confirm(CONFIRM_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    fireEvent.click(screen.getByRole('button', { name: '再想想' }))
    await flushDialogClose()
    expect(screen.getByText('resolved:false')).toBeTruthy()
  })

  it('resolves false on Escape', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.confirm(CONFIRM_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await flushDialogClose()
    expect(screen.getByText('resolved:false')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('styles the confirm action as destructive when danger is set', () => {
    render(
      <DialogHost>
        <Trigger
          label="trigger"
          run={(api) => api.confirm({ ...CONFIRM_OPTIONS, confirmLabel: '清空', danger: true })}
        />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    const confirm = screen.getByRole('button', { name: '清空' })
    expect(confirm.className).toContain('destructive')
    expect(confirm.className).not.toContain('bg-primary')
  })

  it('renders the items option as a bullet list under the message', () => {
    render(
      <DialogHost>
        <Trigger
          label="trigger"
          run={(api) =>
            api.confirm({
              ...CONFIRM_OPTIONS,
              items: ['未完成的回合将被中止', '工作区未提交的改动将保留', '该操作不可撤销']
            })}
        />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    const list = screen.getByRole('list')
    expect(list.tagName).toBe('UL')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '未完成的回合将被中止',
      '工作区未提交的改动将保留',
      '该操作不可撤销'
    ])
  })

  it('renders no bullet list when items is omitted', () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.confirm(CONFIRM_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    expect(screen.queryByRole('list')).toBeNull()
  })
})

describe('useDialog prompt', () => {
  const PROMPT_OPTIONS = {
    title: '重命名会话',
    message: '输入新的会话名称。',
    defaultValue: '旧名字',
    placeholder: '会话名称',
    confirmLabel: '保存',
    cancelLabel: '取消'
  }

  it('starts from defaultValue and resolves the edited value', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.prompt(PROMPT_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    const input = screen.getByRole('textbox', { name: '重命名会话' })
    expect((input as HTMLInputElement).value).toBe('旧名字')
    expect((input as HTMLInputElement).placeholder).toBe('会话名称')

    fireEvent.change(input, { target: { value: '新名字' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await flushDialogClose()
    expect(screen.getByText('resolved:新名字')).toBeTruthy()
  })

  it('keeps the dialog open and shows the caller error on validation failure', async () => {
    render(
      <DialogHost>
        <Trigger
          label="trigger"
          run={(api) =>
            api.prompt({
              ...PROMPT_OPTIONS,
              defaultValue: '',
              validate: (value) => (value.trim() === '' ? '不能为空' : null)
            })}
        />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('不能为空')
    expect(screen.getByText('idle')).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '合法' } })
    // Editing clears the error without a new submit.
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await flushDialogClose()
    expect(screen.getByText('resolved:合法')).toBeTruthy()
  })

  it('resolves null on Escape', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.prompt(PROMPT_OPTIONS)} />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await flushDialogClose()
    expect(screen.getByText('resolved:null')).toBeTruthy()
  })
})

describe('useDialog show', () => {
  it('renders custom content and resolves when the caller-named close button is clicked', async () => {
    render(
      <DialogHost>
        <Trigger
          label="trigger"
          run={(api) =>
            api.show({
              title: '导出预览',
              closeLabel: '关闭预览',
              content: <div>自定义内容区</div>
            })}
        />
      </DialogHost>
    )
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    expect(screen.getByText('自定义内容区')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
    await flushDialogClose()
    expect(screen.getByText('resolved:undefined')).toBeTruthy()
  })
})

describe('dialog focus and queueing', () => {
  it('moves focus into the dialog and returns it to the trigger after closing', async () => {
    render(
      <DialogHost>
        <Trigger label="trigger" run={(api) => api.confirm(CONFIRM_OPTIONS)} />
      </DialogHost>
    )
    const trigger = screen.getByRole('button', { name: 'trigger' })
    trigger.focus()
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '清空会话' })
    expect(dialog.contains(document.activeElement)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    await flushDialogClose()
    expect(document.activeElement).toBe(trigger)
  })

  it('queues the second request until the first dialog settles', async () => {
    render(
      <DialogHost>
        <Trigger label="first" run={(api) => api.confirm({ ...CONFIRM_OPTIONS, title: '第一个对话框' })} />
        <Trigger label="second" run={(api) => api.confirm({ ...CONFIRM_OPTIONS, title: '第二个对话框' })} />
      </DialogHost>
    )
    // Radix hides everything outside an open dialog from the accessibility
    // tree, so both triggers must be resolved before the first one opens.
    const first = screen.getByRole('button', { name: 'first' })
    const second = screen.getByRole('button', { name: 'second' })
    fireEvent.click(first)
    expect(screen.getByRole('dialog', { name: '第一个对话框' })).toBeTruthy()

    fireEvent.click(second)
    expect(screen.queryByRole('dialog', { name: '第二个对话框' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    await flushDialogClose()
    expect(screen.queryByRole('dialog', { name: '第一个对话框' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '第二个对话框' })).toBeTruthy()
  })
})

describe('useDialog without a provider', () => {
  it('throws a developer error naming the required host', () => {
    function BareConsumer() {
      useDialog()
      return null
    }
    expect(() => render(<BareConsumer />)).toThrow(
      'useDialog must be used inside <DialogHost>: no dialog provider is mounted above this component.'
    )
  })
})
