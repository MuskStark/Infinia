import { render, type RenderOptions } from '@testing-library/react'
import { vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { LearningBridgeProvider } from './bridge/react.js'
import type { LearningBridgeClient } from './bridge/client.js'
import type { ToolResult } from './bridge/result.js'
import type { ConfigStatusView, LessonDetailView, LessonsPageView, ProgressView } from './types.js'

/** Renders inside the bridge provider every component needs. Test support only; the
 * stylesheet class test excludes this file. */
export function renderWithBridge(
  ui: ReactElement,
  bridge: LearningBridgeClient,
  options?: Omit<RenderOptions, 'wrapper'>,
): ReturnType<typeof render> {
  return render(ui, {
    ...options,
    wrapper: ({ children }: { children: ReactNode }) => (
      <LearningBridgeProvider client={bridge}>{children}</LearningBridgeProvider>
    ),
  })
}

export function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, data }
}

export function fail(code: string, message = ''): Extract<ToolResult, { ok: false }> {
  return { ok: false, code, message }
}

/** specs/happylearning R10's own example, adjusted so the elective side is reached. */
export const PROGRESS: ProgressView = {
  majorTotal: 10,
  majorGoal: 45,
  majorPassed: '0',
  electiveTotal: 20,
  electiveGoal: 15,
  electivePassed: '已达标',
  updatedAt: '2026-12-21T07:30:00.000Z',
}

/** The wire shape `learning_progress` answers with (R10). */
export const PROGRESS_DATA: Record<string, unknown> = {
  majorTotal: 10,
  majorGoal: 45,
  majorPassed: '0',
  electiveTotal: 20,
  electiveGoal: 15,
  electivePassed: '已达标',
  updatedAt: '2026-12-21T07:30:00.000Z',
}

export const CONFIGURED: ConfigStatusView = {
  configured: true,
  baseUrl: 'https://learn.example.com',
  passkeyConfigured: true,
}

export const LESSONS_PAGE: LessonsPageView = {
  kind: 'major',
  page: 1,
  pageSize: 16,
  totalCount: null,
  items: [
    { lessonId: 101, name: '安全生产第一课', classHour: 1.5, isOnline: 1, isPassed: 0 },
    { lessonId: 102, name: '消防安全知识', classHour: 2, isOnline: 1, isPassed: 1 },
    { lessonId: 103, name: '职业病防治', classHour: 0.5, isOnline: 0, isPassed: null },
  ],
}

export const DETAIL: LessonDetailView = {
  lessonId: 101,
  name: '安全生产第一课',
  classHour: 1.5,
  progress: 60,
  passed: 0,
  coursewares: [
    { coursewareId: 1, name: '第一讲 入门', durationSeconds: 2220, learnedSeconds: 600, progress: 27, passed: 0 },
    { coursewareId: 2, name: '第二讲 实操', durationSeconds: null, learnedSeconds: null, progress: null, passed: null },
    { coursewareId: 3, name: '第三讲 考核', durationSeconds: 3661, learnedSeconds: 3661, progress: 100, passed: 1 },
  ],
}

/** A full LearningBridgeClient fake: every method a vi.fn resolving to an empty success. */
export function makeBridge(overrides: Partial<LearningBridgeClient> = {}): LearningBridgeClient {
  return {
    ready: true,
    locale: 'zh',
    theme: 'light',
    initial: null,
    configGet: vi.fn(() => Promise.resolve(ok({ configured: false, baseUrl: null, passkeyConfigured: false }))),
    configSave: vi.fn(() =>
      Promise.resolve(ok({ baseUrl: 'https://learn.example.com', lessonTypes: { major: '64', elective: '1' } })),
    ),
    configClear: vi.fn(() => Promise.resolve(ok({ cleared: true }))),
    passkeySet: vi.fn(() => Promise.resolve(ok({ passkeyConfigured: true }))),
    passkeyClear: vi.fn(() => Promise.resolve(ok({ passkeyConfigured: false }))),
    progress: vi.fn(() =>
      Promise.resolve(
        ok({
          majorTotal: 0,
          majorGoal: 0,
          majorPassed: null,
          electiveTotal: 0,
          electiveGoal: 0,
          electivePassed: null,
          updatedAt: '',
        }),
      ),
    ),
    lessons: vi.fn(() => Promise.resolve(ok({ kind: 'major', page: 1, pageSize: 16, totalCount: null, items: [] }))),
    lesson: vi.fn(() =>
      Promise.resolve(ok({ lessonId: 0, name: '', classHour: 0, progress: null, passed: null, coursewares: [] })),
    ),
    ...overrides,
  } as LearningBridgeClient
}
