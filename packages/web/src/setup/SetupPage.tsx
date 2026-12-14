/*
 * F6.2 first-run setup (route /setup, outside the app shell per the firstrun
 * mockup). Three steps with free movement backwards:
 *   1. pick or add a provider and test it (ProviderStep),
 *   2. pick the default model, optionally syncing the catalogue (ModelStep),
 *   3. pick the default sandbox level (SandboxStep).
 * 「开始使用」 writes the draft with PATCH /api/v1/settings — exactly
 * { chat: { defaultModelId, defaultSandbox } } — flips the F6.1 startup
 * verdict to `ready` (otherwise the root route's beforeLoad would bounce the
 * home navigation straight back to this wizard) and navigates to /.
 * The v1 "backend type selection" wizard is deliberately not carried over.
 */
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import type { SandboxLevel } from '@infinia/v2-protocol'

import { useApi } from '../chat/session/api.js'
import { setStartupVerdict } from '../startup/verdict.js'
import { describeError, EMPTY_PROVIDER_FORM, type ProviderForm, type SettledProvider } from './common.js'
import { ModelStep } from './ModelStep.js'
import { SetupTitleBar } from './SetupTitleBar.js'
import { ProviderStep } from './ProviderStep.js'
import { SandboxStep } from './SandboxStep.js'

import { AppLogo } from '../app/AppLogo.js'

const STEP_KEYS = ['app.setup.step.provider', 'app.setup.step.model', 'app.setup.step.sandbox'] as const

function StepIndicator({ current }: { current: number }): ReactNode {
  const { t } = useTranslation()
  return (
    <ol className="mb-6 flex justify-center gap-7" data-part="setup-steps">
      {STEP_KEYS.map((key, index) => {
        const done = index < current
        const active = index === current
        return (
          <li
            key={key}
            aria-current={active ? 'step' : undefined}
            data-part="setup-step-badge"
            data-step={index}
            data-state={active ? 'on' : done ? 'done' : 'todo'}
            className={`flex items-center gap-2 text-[length:var(--fs-13)] ${
              active ? 'text-[color:var(--text)]' : done ? 'text-[color:var(--text-2)]' : 'text-[color:var(--text-3)]'
            }`}
          >
            <span
              className={`grid h-[22px] w-[22px] place-items-center rounded-full text-xs ${
                active
                  ? 'bg-[color:var(--bg-inverse)] text-[color:var(--bg)]'
                  : done
                    ? 'bg-[color:var(--success-soft)] text-[color:var(--success)]'
                    : 'bg-[color:var(--bg-muted)] text-[color:var(--text-3)]'
              }`}
            >
              {done ? '✓' : index + 1}
            </span>
            {t(key)}
          </li>
        )
      })}
    </ol>
  )
}

export function SetupPage(): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [form, setForm] = useState<ProviderForm>(EMPTY_PROVIDER_FORM)
  const [settled, setSettled] = useState<SettledProvider | null>(null)
  const [modelId, setModelId] = useState<string | null>(null)
  const [sandbox, setSandbox] = useState<SandboxLevel>('workspace-write')

  const finish = useMutation({
    mutationFn: () =>
      api.settings.updateSettings({ chat: { defaultModelId: modelId, defaultSandbox: sandbox } }),
    onSuccess: () => {
      // Setup is done: release the gate's redirect, then go home.
      setStartupVerdict('ready')
      void navigate({ to: '/' })
    },
  })

  return (
    <main data-page="setup" className="flex min-h-screen flex-col bg-background text-foreground">
      {/* R137: the window's first row — traffic-light reserve / window keys. */}
      <SetupTitleBar />
      <div className="grid flex-1 place-items-center">
      <div className="w-full max-w-[560px] px-6 pb-[60px]">
        <AppLogo data-part="setup-logo" className="mx-auto mb-4 h-[84px] w-[84px] select-none" />
        <h1 className="text-center text-[length:var(--fs-18)] font-semibold">{t('app.setup.title')}</h1>
        <p className="mt-1 text-center text-[length:var(--fs-13)] text-[color:var(--text-2)]">
          {t('app.setup.subtitle')}
        </p>

        <div className="mt-6">
          <StepIndicator current={step} />
          {step === 2 ? (
            <SandboxStep
              sandbox={sandbox}
              onSandboxChange={setSandbox}
              saving={finish.isPending}
              errorMessage={finish.isError ? describeError(finish.error) : null}
              onBack={() => {
                setStep(1)
              }}
              onFinish={() => {
                finish.mutate()
              }}
            />
          ) : step === 1 && settled !== null ? (
            <ModelStep
              settled={settled}
              modelId={modelId}
              onModelChange={setModelId}
              onBack={() => {
                setStep(0)
              }}
              onNext={() => {
                setStep(2)
              }}
            />
          ) : (
            <ProviderStep
              form={form}
              onFormChange={setForm}
              settled={settled}
              onSettled={setSettled}
              onNext={() => {
                setStep(1)
              }}
            />
          )}
        </div>
      </div>
      </div>
    </main>
  )
}
