/*
 * Condition-node form (card W4, ui-workflow R18): left value, the eight
 * operators of S-10, right value (hidden for 存在/exists); both values are
 * template-bearing text fields with the 插入引用 menu. Each side commits on
 * blur / Enter as one history step (R20).
 */
import { WorkflowGraphConditionOps, type WorkflowGraphNode } from '@infinia/v2-protocol'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { NodePatch } from '../../canvas/operations.js'

import type { UpstreamRef } from '../upstream.js'
import { CommittedInput } from './draft.js'
import { InsertReference } from './InsertReference.js'

export interface ConditionFormProps {
  node: Extract<WorkflowGraphNode, { type: 'condition' }>
  upstream: UpstreamRef[]
  onCommit(patch: NodePatch): void
}

const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function ConditionForm({ node, upstream, onCommit }: ConditionFormProps): ReactNode {
  const { t } = useTranslation()
  const expr = node.expr
  const setExpr = (patch: Partial<typeof expr>): void => {
    onCommit({ expr: { ...expr, ...patch } })
  }

  return (
    <div data-part="inspector-condition-form" className="flex flex-col gap-2.5">
      <div>
        <div className="flex items-center justify-between gap-1.5">
          <span className={LABEL_CLASS}>{t('app.workflow.editor.condition.left')}</span>
          <InsertReference
            refs={upstream}
            onInsert={(template) => {
              setExpr({ left: expr.left + template })
            }}
          />
        </div>
        <CommittedInput
          className={`${CONTROL_CLASS} mt-0.5 font-[family-name:var(--mono)]`}
          aria-label={t('app.workflow.editor.condition.left')}
          value={expr.left}
          onCommit={(next) => {
            setExpr({ left: next })
          }}
        />
      </div>

      <label className="block">
        <span className={LABEL_CLASS}>{t('app.workflow.editor.condition.op')}</span>
        <select
          aria-label={t('app.workflow.editor.condition.op')}
          data-part="condition-op-select"
          value={expr.op}
          onChange={(event) => {
            setExpr({ op: event.target.value as (typeof WorkflowGraphConditionOps)[number] })
          }}
          className={`${CONTROL_CLASS} mt-0.5 cursor-pointer`}
        >
          {WorkflowGraphConditionOps.map((op) => (
            <option key={op} value={op}>
              {t(`app.workflow.editor.op.${op}`)}
            </option>
          ))}
        </select>
      </label>

      {expr.op !== 'exists' ? (
        <div>
          <div className="flex items-center justify-between gap-1.5">
            <span className={LABEL_CLASS}>{t('app.workflow.editor.condition.right')}</span>
            <InsertReference
              refs={upstream}
              onInsert={(template) => {
                setExpr({ right: (expr.right ?? '') + template })
              }}
            />
          </div>
          <CommittedInput
            className={`${CONTROL_CLASS} mt-0.5 font-[family-name:var(--mono)]`}
            aria-label={t('app.workflow.editor.condition.right')}
            value={expr.right ?? ''}
            onCommit={(next) => {
              setExpr({ right: next })
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
