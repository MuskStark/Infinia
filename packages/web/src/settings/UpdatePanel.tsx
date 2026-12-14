/*
 * The update panel (F4.10, design about-light.png): the UI states of S-14
 * projected from `UpdateStatus.status` — 未检查/已是最新 (idle), 检查中
 * (checking), 可更新 (downloading/ready with latestVersion + progress),
 * 失败 (failed), and 〔2026-12-13 补 · 发布卡〕 手动下载 (available): a newer
 * version exists but this build cannot auto-install it (an unsigned macOS
 * build), so the panel shows the version, the notes and a Download button
 * that opens the release asset in the browser. Progress rides the poll (the
 * update domain emits no events); install is POST /updates/install and only
 * surfaces on hosts whose Platform reports the `updates` capability — the
 * browser hides the button (S-14 R28: 409 without a host anyway).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../chat/session/api.js'
import { useUpdatePush } from '../desktop/updatePush.js'
import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { PRIMARY_BUTTON_CLASS, ACTION_BUTTON_CLASS } from './controls.js'
import { isDeveloperPreview } from './developerPreview.js'
import { UPDATES_QUERY_KEY, useUpdateStatusQuery } from './queries.js'

/** The UI projection (S-14「检查更新四态」+ the manual-download state). */
export type UpdateUiState = 'idle' | 'checking' | 'available' | 'ready' | 'failed'

export function updateUiStateOf(status: UpdateStatusLike): UpdateUiState {
  if (status.status === 'checking') return 'checking'
  if (status.status === 'failed') return 'failed'
  if (status.status === 'available') return 'available'
  if (status.status === 'downloading' || status.status === 'ready') return 'ready'
  return 'idle'
}

/** Structural subset of UpdateStatus used here (keeps the helper testable). */
export interface UpdateStatusLike {
  status: 'idle' | 'checking' | 'downloading' | 'available' | 'ready' | 'failed'
  latestVersion?: string | undefined
  progress?: number | undefined
  notes?: string | undefined
  downloadUrl?: string | undefined
}

export function UpdatePanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  // R30: the panel rides the /about route too, whose bare previews run
  // without the provider stack — the optional seam degrades to the browser
  // registry (no updates capability) instead of throwing.
  const platform = useOptionalPlatform()
  const query = useUpdateStatusQuery(api)

  // F7.3: the desktop `platform:updateState` push is the updater truth — the
  // host pushes checking/download progress/ready without a round-trip, so it
  // overlays the poll result; the browser (no pushes) keeps polling GET
  // /updates exactly as before.
  const pushed = useUpdatePush()
  const status = pushed ?? query.data ?? null
  const uiState: UpdateUiState = status === null ? 'idle' : updateUiStateOf(status)
  const canInstall = platform.capabilities().updates
  const latest = status?.latestVersion
  const progress = status?.progress
  // 〔2026-12-14 补 · 预发布版本〕an update carrying the house prerelease form
  // X.Y.Z-preview.N is announced as a developer preview.
  const previewUpdate = typeof latest === 'string' && isDeveloperPreview(latest)

  const checkNow = (): void => {
    if (api === null) return
    void query.refetch().catch(() => {
      toast.error(t('app.updates.checkFailed'))
    })
  }

  const install = (): void => {
    if (api === null || status === null) return
    api.system
      .installUpdate()
      .then(() => {
        // Accepted: the host quits and reinstalls; keep polling until then.
        void queryClient.invalidateQueries({ queryKey: UPDATES_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.updates.installFailed'))
      })
  }

  // 〔2026-12-13 补〕the manual Download button (available state): opens the
  // release asset outside the app; the host's openExternal enforces http(s).
  const downloadUrl = status?.downloadUrl
  const download = (): void => {
    if (downloadUrl === undefined) return
    void platform.openExternal(downloadUrl).catch(() => {
      toast.error(t('app.updates.downloadFailed'))
    })
  }

  return (
    <div data-part="update-panel" data-state={uiState} className="flex items-start gap-4 py-4">
      <div className="w-[150px] shrink-0 pt-1.5 text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">
        {t('app.updates.title')}
      </div>
      <div className="min-w-0 flex-1">
        {uiState === 'idle' ? (
          <p data-part="update-idle" className="pt-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
            {t('app.updates.state.idle')}
          </p>
        ) : null}
        {uiState === 'checking' ? (
          <p data-part="update-checking" className="pt-1.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
            {t('app.updates.state.checking')}
          </p>
        ) : null}
        {uiState === 'available' ? (
          <div data-part="update-available">
            <p className="text-[length:var(--fs-13)] text-[color:var(--text)]">
              {t(previewUpdate ? 'app.updates.state.availablePreview' : 'app.updates.state.available', { version: latest ?? '' })}
            </p>
            {status?.notes !== undefined && status.notes !== '' ? (
              <p className="mt-1 whitespace-pre-line text-[length:var(--fs-13)] leading-5 text-[color:var(--text-2)]">
                {status.notes}
              </p>
            ) : null}
          </div>
        ) : null}
        {uiState === 'ready' ? (
          <div data-part="update-ready">
            <p className="text-[length:var(--fs-13)] text-[color:var(--text)]">
              {t(previewUpdate ? 'app.updates.state.readyPreview' : 'app.updates.state.ready', { version: latest ?? '' })}
            </p>
            {typeof progress === 'number' ? (
              <div
                data-part="update-progress"
                role="progressbar"
                aria-valuenow={Math.round(progress)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--bg-muted)]"
              >
                <div
                  className="h-full rounded-full bg-[color:var(--accent)]"
                  style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {uiState === 'failed' ? (
          <p data-part="update-failed" className="pt-1.5 text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t('app.updates.state.failed')}
          </p>
        ) : null}

        <div className="mt-3 flex items-center gap-2">
          <button type="button" data-part="update-check" onClick={checkNow} className={ACTION_BUTTON_CLASS}>
            {t('app.updates.check')}
          </button>
          {uiState === 'available' && typeof downloadUrl === 'string' ? (
            <button type="button" data-part="update-download" onClick={download} className={PRIMARY_BUTTON_CLASS}>
              {t('app.updates.download')}
            </button>
          ) : null}
          {uiState === 'ready' && canInstall ? (
            <button type="button" data-part="update-install" onClick={install} className={PRIMARY_BUTTON_CLASS}>
              {t('app.updates.install')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
