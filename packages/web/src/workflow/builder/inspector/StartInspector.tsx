/*
 * The start settings panel body (card E3): title intro and one card per
 * run-input field (StartFieldCard), plus "Add input". Every committed edit
 * is one onApplyDoc (one history step).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowGraphFieldDef } from '@infinia/v2-protocol'

import type { StartInspectorProps } from '../contracts.js'

import { StartFieldCard, retyped } from './startField.js'

export default function StartInspector({ doc, onApplyDoc }: StartInspectorProps): ReactNode {
  const { t } = useTranslation()
  const start = doc.graph.nodes.find((node): node is Extract<typeof node, { type: 'start' }> => node.type === 'start')
  if (start === undefined) return null
  const inputs = start.inputs

  const writeInputs = (next: WorkflowGraphFieldDef[]): void => {
    onApplyDoc({
      ...doc,
      graph: {
        ...doc.graph,
        nodes: doc.graph.nodes.map((node) => (node.type === 'start' ? { ...node, inputs: next } : node)),
      },
    })
  }

  const addField = (): void => {
    const used = new Set(inputs.map((def) => def.id))
    let n = inputs.length + 1
    while (used.has(`field${String(n)}`)) n += 1
    writeInputs([...inputs, { id: `field${String(n)}`, type: 'string', label: '' }])
  }

  return (
    <div data-part="start-inspector" className="flex flex-col gap-2.5">
      <p className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]" data-part="start-title">
        {t('app.workflow.builder.inspector.kind.start')}
      </p>
      <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="start-intro">
        {t('app.workflow.builder.start.intro')}
      </p>
      {inputs.map((def, index) => (
        <StartFieldCard
          key={`${def.id}-${String(index)}`}
          def={def}
          index={index}
          inputs={inputs}
          t={(key, params) => t(key, params ?? {})}
          onPatch={(patch) => {
            writeInputs(
              inputs.map((entry, at) =>
                at === index
                  ? // A type change rebuilds the def; other patches merge.
                    ('type' in patch && patch.type !== undefined ? retyped(entry, patch.type) : { ...entry, ...patch })
                  : entry,
              ),
            )
          }}
          onRemove={() => {
            writeInputs(inputs.filter((_, at) => at !== index))
          }}
        />
      ))}
      <button
        type="button"
        data-part="start-field-add"
        data-testid="start-field-add"
        onClick={addField}
        className="h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
      >
        {t('app.workflow.builder.start.add')}
      </button>
    </div>
  )
}
