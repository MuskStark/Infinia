/*
 * The F2.12 composite for the chat header: the model picker, the sandbox
 * picker, the plan-mode toggle, the reasoning-effort picker and the
 * subagent-model pill wired to one session's server state (card F2.12; the
 * reasoning pill added by specs/web R9 card W1, the 计划 toggle by specs/web
 * R10 card W2, the subagent pill by specs/web R169 ②, the 经济模式 toggle
 * by specs/economy R2, riding after the subagent pill). The header keeps
 * its read-only pills; the page mounts this component beside them (one row)
 * and hands it the routed session id.
 */
import type { ReasoningEffort, SandboxLevel } from '@infinia/v2-protocol'

import { EconomyToggle } from './EconomyToggle.js'
import { ModelPicker } from './ModelPicker.js'
import { PlanToggle } from './PlanToggle.js'
import { ReasoningPicker } from './ReasoningPicker.js'
import { SandboxPicker } from './SandboxPicker.js'
import { SubagentModelPicker } from './SubagentModelPicker.js'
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

  // specs/economy R7: the label of the model the automatic step would pick,
  // shared by the toggle's tooltip and the subagent pill's follow row — only
  // while the automatic step will actually decide (economy on, no session
  // pin, no global role — R4's explicit first — and a candidate survives the
  // ranking). An unresolvable id falls back to the bare id (labelOf
  // semantics).
  const autoModelLabel =
    controls.economy &&
    controls.subagentModel === null &&
    controls.globalSubagentModelId === null &&
    controls.economyAutoModelId !== null
      ? (controls.models.find((model) => model.id === controls.economyAutoModelId)?.label ??
        controls.economyAutoModelId)
      : null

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
      {/* R169 ②: the 子代理模型 pill rides after the reasoning pill; the
          task tool is callable from every session, so it renders whenever
          this row does. While economy mode's automatic step will decide
          (specs/economy R7), its follow row names the auto model. */}
      <SubagentModelPicker
        autoModelLabel={autoModelLabel}
        defaultModelId={controls.defaultModelId}
        disabled={controls.pending}
        globalModelId={controls.globalSubagentModelId}
        models={controls.models}
        providers={controls.providers}
        value={controls.subagentModel}
        onChange={controls.changeSubagentModel}
      />
      {/* specs/economy R2: the 经济模式 pill rides after the subagent pill,
          patching the session like the other toggles in this row. */}
      <EconomyToggle
        autoModelLabel={autoModelLabel}
        disabled={controls.pending}
        on={controls.economy}
        onChange={controls.changeEconomy}
      />
    </div>
  )
}
