// Card F2.11 acceptance (chip row): an upload chip walks the three states —
// uploading with a percentage, done (removable), failed (retryable) — retries
// re-invoke the shell's upload path, and the read-only SentChips render the
// attachment ids a sent message carries above its bubble.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { ComposerChips, SentChips, type ComposerChip } from './AttachmentChips.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const uploadingChip: ComposerChip = { kind: 'upload', key: 'u1', name: 'report.pdf', state: 'uploading', percent: 40 }
const doneChip: ComposerChip = { kind: 'upload', key: 'u2', name: 'log.txt', state: 'done', percent: 100 }
const failedChip: ComposerChip = { kind: 'upload', key: 'u3', name: 'boom.bin', state: 'failed', percent: 0 }
const referenceChip: ComposerChip = { kind: 'reference', key: 'r1', name: 'a.ts', value: 'src/a.ts' }

describe('ComposerChips states', () => {
  it('uploading shows the percentage and no retry', () => {
    const onRetry = vi.fn()
    render(<ComposerChips chips={[uploadingChip]} onRemove={vi.fn()} onRetry={onRetry} />)
    const chip = document.querySelector('[data-part="attachment-chip"]')
    expect(chip?.getAttribute('data-state')).toBe('uploading')
    expect(chip?.getAttribute('data-upload-percent')).toBe('40')
    expect(screen.getByText('40%')).toBeTruthy()
    expect(document.querySelector('[data-part="chip-retry"]')).toBeNull()
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('done chips are removable and carry no progress', () => {
    const onRemove = vi.fn()
    render(<ComposerChips chips={[doneChip]} onRemove={onRemove} onRetry={vi.fn()} />)
    const chip = document.querySelector('[data-part="attachment-chip"]')
    expect(chip?.getAttribute('data-state')).toBe('done')
    expect(document.querySelector('[data-part="chip-progress"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '移除 log.txt' }))
    expect(onRemove).toHaveBeenCalledWith('u2')
  })

  it('failed chips show the failure and retry re-invokes the shell', () => {
    const onRetry = vi.fn()
    render(<ComposerChips chips={[failedChip]} onRemove={vi.fn()} onRetry={onRetry} />)
    const chip = document.querySelector('[data-part="attachment-chip"]')
    expect(chip?.getAttribute('data-state')).toBe('failed')
    expect(screen.getByText('上传失败')).toBeTruthy()
    expect(onRetry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onRetry).toHaveBeenCalledWith('u3')
  })

  it('reference chips render done and the row is labelled', () => {
    render(<ComposerChips chips={[referenceChip]} onRemove={vi.fn()} onRetry={vi.fn()} />)
    const chip = document.querySelector('[data-part="attachment-chip"]')
    expect(chip?.getAttribute('data-kind')).toBe('reference')
    expect(chip?.getAttribute('data-state')).toBe('done')
    expect(screen.getByRole('list', { name: '附件与引用' })).toBeTruthy()
  })

  it('renders nothing without chips', () => {
    const { container } = render(<ComposerChips chips={[]} onRemove={vi.fn()} onRetry={vi.fn()} />)
    expect(container.querySelector('[data-part="composer-chips"]')).toBeNull()
  })
})

describe('SentChips above the bubble', () => {
  it('renders one read-only chip per attachment id, none without ids', () => {
    const first = render(<SentChips attachments={['at_1', 'at_2']} />)
    expect(document.querySelector('[data-part="sent-chips"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-part="sent-chip"]')).toHaveLength(2)
    first.unmount()

    const empty = render(<SentChips attachments={[]} />)
    expect(empty.container.querySelector('[data-part="sent-chips"]')).toBeNull()
  })

  // Card U-D (Cherry MessageAttachments cards): sent attachments render as
  // 288px cards — 16px radius on the muted ground, 12px padding, a 40px
  // file-type icon, the 14px name and the muted 12px meta line. The timeline
  // entry carries ids only, so the id stands in for the name.
  it('renders the Cherry attachment card anatomy (card U-D)', () => {
    render(<SentChips attachments={['at_1']} />)
    const card = document.querySelector('[data-part="sent-chip"]') as HTMLElement
    expect(card.className).toContain('w-72')
    expect(card.className).toContain('max-w-full')
    expect(card.className).toContain('rounded-[16px]')
    expect(card.className).toContain('bg-[color:var(--bg-muted)]')
    expect(card.className).toContain('p-3')
    expect(card.getAttribute('title')).toBe('at_1')
    // The 40px icon slot carries the file glyph.
    const icon = card.querySelector('span[aria-hidden="true"]')
    expect(icon?.className).toContain('size-10')
    expect(icon?.querySelector('svg')).not.toBeNull()
    // 14px name (the id), 12px muted meta line under it.
    const name = card.querySelector('span.block.truncate')
    expect(name?.className).toContain('text-[length:var(--fs-14)]')
    expect(name?.textContent).toBe('at_1')
    expect(card.textContent ?? '').toContain('附件')
    const metaNode = Array.from(card.querySelectorAll('span')).find(
      (node) => node.textContent === '附件' && node.className.includes('mt-0.5'),
    )
    expect(metaNode?.className).toContain('text-[length:var(--fs-12)]')
    expect(metaNode?.className).toContain('text-[color:var(--text-3)]')
  })

  // Card V-F (audit's sent-attachment data gap): rich refs carry the real
  // file name in the 14px line and the mediaType in the muted 12px meta line.
  it('renders the real name and the mediaType meta line for rich refs (card V-F)', () => {
    render(
      <SentChips
        attachments={[
          { id: 'at_1', name: '截图.png', mediaType: 'image/png' },
          { id: 'at_2', name: 'report.pdf' },
        ]}
      />,
    )
    const cards = document.querySelectorAll('[data-part="sent-chip"]')
    expect(cards).toHaveLength(2)
    const first = cards[0] as HTMLElement
    expect(first.getAttribute('title')).toBe('截图.png')
    const firstName = first.querySelector('span.block.truncate')
    expect(firstName?.textContent).toBe('截图.png')
    expect(firstName?.className).toContain('text-[length:var(--fs-14)]')
    const firstMeta = Array.from(first.querySelectorAll('span')).find((node) => node.className.includes('mt-0.5'))
    expect(firstMeta?.textContent).toBe('image/png')
    expect(firstMeta?.className).toContain('text-[length:var(--fs-12)]')
    expect(firstMeta?.className).toContain('text-[color:var(--text-3)]')
    // A ref with a name but no mediaType falls back to the generic meta label.
    const second = cards[1] as HTMLElement
    expect(second.querySelector('span.block.truncate')?.textContent).toBe('report.pdf')
    expect(second.textContent ?? '').toContain('附件')
  })
})
