/*
 * The F2.12 composite for the chat header: the model picker, the sandbox
 * picker, the plan-mode toggle and the reasoning-effort picker wired to one
 * session's server state (card F2.12; the reasoning pill added by specs/web
 * R9 card W1, the 计划 toggle by specs/web R10 card W2). The header keeps
 * its read-only pills; the page mounts this component beside them (one row)
 * and hands it the routed session id.
 */
import type { ReasoningEffort, SandboxLevel } from '@infinia/v2-protocol'

import { ModelPicker } from './ModelPicker.js'
import { PlanToggle } from './PlanToggle.js'
import { ReasoningPicker } from './ReasoningPicker.js'
import { SandboxPicker } from './SandboxPicker.js'
import { useSessionModelAndSandbox } from './useSessionModelAndSandbox.js'

export interface SessionControlsProps {
  sessionId: string
}

export function SessionControls({ sessionId }: SessionControlsProps) {
  const controls = useSessionModelAndSandbox(sessionId)
  if (controls.sandbox === null) return null

  const changeSandbox = (sandbox: SandboxLevel, confirmed: boolean): void => {
    controls.changeSandbox(sandbox, confirmed)
  }

  const changeReasoningEffort = (effort: ReasoningEffort | null): void => {
    controls.changeReasoningEffort(effort)
  }

  return (
    <div data-slot="session-controls" className="flex items-center gap-1.5">
      <ModelPicker
        defaultModelId={controls.defaultModelId}
        models={controls.models}
        providers={controls.providers}
        value={controls.session?.model ?? null}
        onChange={controls.changeModel}
      />
      <SandboxPicker disabled={controls.pending} value={controls.sandbox} onChange={changeSandbox} />
      {/* R10 (card W2): the 计划 toggle rides the same session PATCH flow;
          without a session this row does not render at all. */}
      <PlanToggle disabled={controls.pending} value={controls.mode} onChange={controls.changeMode} />
      {/* R9: no model anywhere (pinned or settings default) — nothing to think with. */}
      <ReasoningPicker
        disabled={controls.pending || !controls.hasModel}
        value={controls.reasoningEffort}
        onChange={changeReasoningEffort}
      />
    </div>
  )
}
