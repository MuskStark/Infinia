import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Demo } from './Demo.js'

describe('Demo 样例页', () => {
  it('渲染出就绪标记与 ≥3 个按钮', () => {
    render(<Demo />)
    const root = document.querySelector('[data-demo="ready"]')
    expect(root).not.toBeNull()
    const buttons = screen.getAllByRole('button')
    expect(buttons.length).toBeGreaterThanOrEqual(3)
  })
})
