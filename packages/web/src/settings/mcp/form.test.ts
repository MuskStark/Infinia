import { describe, expect, it } from 'vitest'

import { initFormState, rowsOfHeaders, toUpdateBody } from './form.js'

const HEADERS = { Authorization: 'Bearer secret-token' }
const state = initFormState(null)
const form = { ...state, name: 'Docs', transport: 'http' as const, url: 'https://mcp.example.com', headerRows: rowsOfHeaders(HEADERS) }

describe('toUpdateBody headers', () => {
  it('sends an empty record when every stored header row was removed', () => {
    expect(toUpdateBody({ ...form, headerRows: [] }, HEADERS).headers).toEqual({})
  })

  it('keeps an untouched existing header without echoing its value', () => {
    const body = toUpdateBody(form, HEADERS)
    expect(body.headers).toEqual({ Authorization: 'Bearer secret-token' })
  })
})
