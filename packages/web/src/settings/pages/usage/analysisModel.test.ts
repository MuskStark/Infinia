import { describe, expect, it } from 'vitest'

import { bucketLabel, buildAnalysis, weekStartOf } from './analysisModel.js'

/**
 * The usage page's analysis regrouping (specs/web R93 〔2026-12-13 修订〕,
 * E273): per-day × per-model rows become the series the five controls ask for.
 */

const ROW = (modelId: string, inputTokens: number, outputTokens: number, requests: number) => ({ modelId, inputTokens, outputTokens, requests })
// 2026-12-01 is a Tuesday; 2026-12-07 a Monday; 2027-01-02 a Saturday.
const DAYS = [
  { date: '2026-12-01', models: [ROW('m-a', 300, 30, 2), ROW('m-b', 500, 50, 1)] },
  { date: '2026-12-03', models: [ROW('m-a', 100, 10, 1)] },
  { date: '2026-12-07', models: [ROW('m-c', 900, 0, 9), ROW('m-a', 60, 0, 3)] },
  { date: '2027-01-02', models: [ROW('m-b', 200, 200, 2)] },
]

describe('buildAnalysis (specs/web E273)', () => {
  it('groups by model, keeps the top groups by the metric and zeroes absent ones', () => {
    const result = buildAnalysis(DAYS, { groupBy: 'model', metric: 'tokens', top: 2, granularity: 'daily' })
    // m-c (900) and m-b (950 →) rank by tokens: m-b 950, m-c 900, m-a 500.
    expect(result.groups).toEqual(['m-b', 'm-c'])
    expect(result.totals).toEqual({ 'm-b': 950, 'm-c': 900 })
    expect(result.points).toEqual([
      { label: '2026-12-01', values: { 'm-b': 550, 'm-c': 0 } },
      { label: '2026-12-03', values: { 'm-b': 0, 'm-c': 0 } },
      { label: '2026-12-07', values: { 'm-b': 0, 'm-c': 900 } },
      { label: '2027-01-02', values: { 'm-b': 400, 'm-c': 0 } },
    ])
  })

  it('counts requests when the metric asks for them', () => {
    const result = buildAnalysis(DAYS, { groupBy: 'model', metric: 'requests', top: 10, granularity: 'daily' })
    expect(result.groups.slice(0, 2)).toEqual(['m-c', 'm-a'])
    expect(result.totals).toEqual({ 'm-c': 9, 'm-a': 6, 'm-b': 3 })
  })

  it('groups by provider through the model map; unknown models keep their own group', () => {
    const result = buildAnalysis(DAYS, {
      groupBy: 'provider',
      metric: 'tokens',
      top: 10,
      granularity: 'daily',
      providerOf: (modelId) => (modelId === 'm-a' || modelId === 'm-b' ? 'Local' : undefined),
    })
    expect(result.groups).toEqual(['Local', 'm-c'])
    expect(result.totals).toEqual({ Local: 1450, 'm-c': 900 })
  })

  it('buckets by week (Monday starts), month and a single total', () => {
    expect(weekStartOf('2026-12-01')).toBe('2026-11-30')
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07')
    expect(weekStartOf('2027-01-02')).toBe('2026-12-28')
    expect(bucketLabel('2026-12-07', 'monthly')).toBe('2026-12')
    expect(bucketLabel('2026-12-07', 'total')).toBe('total')

    const weekly = buildAnalysis(DAYS, { groupBy: 'model', metric: 'tokens', top: 1, granularity: 'weekly' })
    expect(weekly.points).toEqual([
      { label: '2026-11-30', values: { 'm-b': 550 } },
      { label: '2026-12-07', values: { 'm-b': 0 } },
      { label: '2026-12-28', values: { 'm-b': 400 } },
    ])
    const monthly = buildAnalysis(DAYS, { groupBy: 'model', metric: 'tokens', top: 1, granularity: 'monthly' })
    expect(monthly.points.map((point) => point.label)).toEqual(['2026-12', '2027-01'])
    const total = buildAnalysis(DAYS, { groupBy: 'model', metric: 'tokens', top: 1, granularity: 'total' })
    expect(total.points).toEqual([{ label: 'total', values: { 'm-b': 950 } }])
  })

  it('answers empty series for an empty window', () => {
    expect(buildAnalysis([], { groupBy: 'model', metric: 'tokens', top: 10, granularity: 'daily' })).toEqual({ groups: [], points: [], totals: {} })
  })
})
