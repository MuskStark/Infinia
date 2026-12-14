/*
 * Card F2.15 预览三态: FilePreview renders the state its WorkspaceFile.kind
 * names — text content as plain text nodes inside a <pre> (never HTML),
 * the truncated hint, the image metadata placeholder, and the binary /
 * too-large hint states with the meta line.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { WorkspaceFile } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { FilePreview } from './FilePreview.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

function textFile(overrides: Partial<WorkspaceFile> = {}): WorkspaceFile {
  return {
    path: 'src/a.ts',
    kind: 'text',
    content: 'const a = 1\nconst b = 2',
    sizeBytes: 24,
    truncated: false,
    ...overrides,
  }
}

function previewContent(): HTMLElement {
  const node = document.querySelector('[data-part="preview-content"]')
  if (node === null || !(node instanceof HTMLElement)) throw new Error('preview content missing')
  return node
}

describe('FilePreview', () => {
  it('renders text content as a text node inside a monospace pre', () => {
    render(<FilePreview file={textFile()} />)
    const pre = previewContent()
    expect(pre.textContent).toBe('const a = 1\nconst b = 2')
    // 安全性:内容必须是纯文本节点,不允许被当作 HTML 渲染。
    expect(pre.children).toHaveLength(0)
    expect(pre.querySelector('*')).toBeNull()
  })

  it('shows the truncated hint only when the content was cut off', () => {
    render(<FilePreview file={textFile({ truncated: true, content: 'const a = 1' })} />)
    expect(screen.getByText('内容过长，只显示前面一部分')).toBeTruthy()
  })

  it('renders an empty text file without a truncated hint', () => {
    render(<FilePreview file={textFile({ content: undefined })} />)
    expect(previewContent().textContent).toBe('')
    expect(screen.queryByText('内容过长，只显示前面一部分')).toBeNull()
  })

  it('shows the image placeholder state with size and media type', () => {
    render(
      <FilePreview
        file={{
          path: 'assets/logo.png',
          kind: 'image',
          mediaType: 'image/png',
          sizeBytes: 2048,
          truncated: false,
        }}
      />,
    )
    const state = document.querySelector('[data-part="preview-state"][data-state="image"]')
    expect(state).not.toBeNull()
    expect(screen.getByText('图片文件，这里不显示内容')).toBeTruthy()
    expect(screen.getByText('大小：2048 字节')).toBeTruthy()
    expect(screen.getByText('类型：image/png')).toBeTruthy()
  })

  it('shows the binary hint state', () => {
    render(
      <FilePreview
        file={{ path: 'blob.bin', kind: 'binary', sizeBytes: 10, truncated: false }}
      />,
    )
    const state = document.querySelector('[data-part="preview-state"][data-state="binary"]')
    expect(state).not.toBeNull()
    expect(screen.getByText('二进制文件，无法预览')).toBeTruthy()
    expect(screen.getByText('大小：10 字节')).toBeTruthy()
  })

  it('shows the too-large hint state', () => {
    render(
      <FilePreview
        file={{ path: 'big.log', kind: 'too-large', sizeBytes: 99_999_999, truncated: false }}
      />,
    )
    const state = document.querySelector('[data-part="preview-state"][data-state="too-large"]')
    expect(state).not.toBeNull()
    expect(screen.getByText('文件过大，无法预览')).toBeTruthy()
  })
})
