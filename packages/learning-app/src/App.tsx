import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { useApp } from '@modelcontextprotocol/ext-apps/react'
import type { App } from '@modelcontextprotocol/ext-apps'
import { APP_INFO, createAppBridgeClient } from './bridge/real.js'
import { LearningBridgeProvider } from './bridge/react.js'
import type { ToolResult } from './bridge/result.js'
import { errorText } from './errors.js'
import { dictionary } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import {
  asConfigStatus,
  asLessonDetail,
  asProgress,
  type ConfigStatusView,
  type LessonDetailView,
  type LessonKind,
  type LessonView,
  type ProgressView,
} from './types.js'
import { ConfigCard } from './ConfigCard.js'
import { ProgressCards } from './ProgressCards.js'
import { LessonList } from './LessonList.js'
import { LessonDetail } from './LessonDetail.js'

const EMPTY_STATUS: ConfigStatusView = { configured: false, baseUrl: '', passkeyConfigured: false }

/** 学习进度 (specs/happylearning 界面): one page — 01 / 登录配置, the two progress
 * cards, 02 / 课程列表 and, on a row click, 课程详情. Strictly read-only towards the
 * platform; every state lives in memory, the iframe keeps no storage. */
export function LearningApp(): ReactNode {
  const [, force] = useReducer((count: number) => count + 1, 0)
  const [client] = useState(() => createAppBridgeClient(force))
  const { app, isConnected, error } = useApp({
    appInfo: APP_INFO,
    capabilities: {},
    onAppCreated: (instance: App) => {
      client.attach(instance)
    },
  })

  useEffect(() => {
    if (isConnected && app !== null) client.markConnected()
  }, [app, isConnected, client])

  // The palette switches on data-theme and defaults to light; the host sends no styles.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', client.theme)
    document.documentElement.lang = client.locale === 'en' ? 'en' : 'zh-CN'
  })

  const dict = dictionary(client.locale)
  const [status, setStatus] = useState<ConfigStatusView>(EMPTY_STATUS)
  const [progress, setProgress] = useState<ProgressView | null>(null)
  const [progressError, setProgressError] = useState<string | null>(null)
  const [openLesson, setOpenLesson] = useState<{ lesson: LessonView; kind: LessonKind } | null>(null)
  const [detail, setDetail] = useState<LessonDetailView | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [listReloadKey, setListReloadKey] = useState(0)
  const wasReadyRef = useRef(false)

  const reloadStatus = useCallback(async (): Promise<ConfigStatusView> => {
    const answer = await client.configGet()
    const next = answer.ok ? asConfigStatus(answer.data) : EMPTY_STATUS
    setStatus(next)
    // Once the App becomes fully configured the list loads again: its first
    // load answered 尚未配置 and nothing else would ask (found on the real host).
    const ready = next.configured && next.passkeyConfigured
    if (ready && !wasReadyRef.current) setListReloadKey((key) => key + 1)
    wasReadyRef.current = ready
    return next
  }, [client])

  const loadProgress = useCallback(
    async (seed?: ToolResult): Promise<void> => {
      const answer = seed ?? (await client.progress())
      if (!answer.ok) {
        // A read failure reports but never clears the numbers already shown (界面).
        setProgressError(errorText(dict, answer))
        return
      }
      setProgressError(null)
      setProgress(asProgress(answer.data))
    },
    [client, dict],
  )

  // One init after the handshake: read the config; a fully configured App refreshes
  // progress on its own, seeding from a replayed learning_progress when one exists.
  const didInitRef = useRef(false)
  useEffect(() => {
    if (didInitRef.current || !client.ready) return
    didInitRef.current = true
    void (async () => {
      const next = await reloadStatus()
      if (!next.configured || !next.passkeyConfigured) return
      const recorded = client.initial ?? null
      const seed =
        recorded !== null && recorded.tool === 'learning_progress' && recorded.result !== null && recorded.result.ok
          ? recorded.result
          : undefined
      void loadProgress(seed)
    })()
  }, [client, reloadStatus, loadProgress])

  function openDetail(lesson: LessonView, kind: LessonKind): void {
    setOpenLesson({ lesson, kind })
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    void (async () => {
      // R13: 专业 rides businessType 64, 选修 rides 1; businessId defaults to the lesson.
      const answer = await client.lesson({ lessonId: lesson.lessonId, businessType: kind === 'major' ? 64 : 1 })
      setDetailLoading(false)
      if (!answer.ok) {
        setDetailError(errorText(dict, answer))
        return
      }
      setDetail(asLessonDetail(answer.data))
    })()
  }

  function closeDetail(): void {
    setOpenLesson(null)
    setDetail(null)
    setDetailError(null)
  }

  if (error !== null) {
    return (
      <main className="ln">
        <div className="ln-body">
          <p className="ln-alert" role="alert">
            {dict['errors.unknown']}
          </p>
        </div>
      </main>
    )
  }

  if (!client.ready) {
    return (
      <main className="ln">
        <div className="ln-body">
          <p className="ln-empty">{dict['common.loading']}</p>
        </div>
      </main>
    )
  }

  return (
    <LearningBridgeProvider client={client}>
      <main className="ln">
        <div className="ln-body">
          <p className="ln-title">{dict['app.title']}</p>
          <ConfigCard dict={dict} status={status} onStatusChanged={reloadStatus} refreshProgress={loadProgress} />
          <ProgressCards dict={dict} progress={progress} />
          {progressError !== null && (
            <p className="ln-alert" role="alert">
              {progressError}
            </p>
          )}
          {/* The list stays mounted under the detail so paging survives 返回列表. */}
          <div hidden={openLesson !== null}>
            <LessonList dict={dict} onOpen={openDetail} reloadKey={listReloadKey} />
          </div>
          {openLesson !== null ? (
            <LessonDetail
              dict={dict}
              lesson={openLesson.lesson}
              detail={detail}
              loading={detailLoading}
              error={detailError}
              onBack={closeDetail}
            />
          ) : null}
        </div>
      </main>
    </LearningBridgeProvider>
  )
}
