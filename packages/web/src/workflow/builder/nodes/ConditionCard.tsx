/*
 * Condition node card (card E2): the branch badge, the operator label as
 * subtitle, and one labelled output dot per branch on the right edge —
 * "Matches" at the top quarter, "Does not match" at the bottom quarter
 * (matching the adapter's declared handle bounds).
 */
import type { NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CONDITION_CARD_HEIGHT,
  ELSE_HANDLE,
  TARGET_HANDLE,
  THEN_HANDLE,
  type CanvasNode,
} from '../../canvas/adapter.js'
import { useCanvasEnv } from './context.js'
import { CardChrome } from './CardChrome.js'
import { DotHandle } from './DotHandle.js'
import { BranchIcon } from './icons.js'
import { nodeColorOf } from '../nodeColor.js'

export function ConditionCard({ id, data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const node = data.node
  if (node.type !== 'condition') return null

  const colour = nodeColorOf(node, env.catalog)
  const title = node.label !== undefined && node.label !== '' ? node.label : t('app.workflow.builder.kind.condition')
  const subtitle = t(`app.workflow.builder.op.${node.expr.op}`)

  return (
    <CardChrome
      nodeId={id}
      kind="condition"
      colour={colour}
      selected={selected === true}
      height={CONDITION_CARD_HEIGHT}
      icon={<BranchIcon />}
      title={title}
      subtitle={subtitle}
      missingCount={0}
      runState={env.runStates.get(id)}
    >
      <DotHandle id={TARGET_HANDLE} kind="target" colour={colour} />
      <DotHandle id={THEN_HANDLE} kind="source" colour={colour} top={`${CONDITION_CARD_HEIGHT * 0.25}px`} />
      <span
        className="absolute right-5 flex -translate-y-1/2 items-center gap-1 text-[11px] text-[color:var(--text-2)]"
        style={{ top: CONDITION_CARD_HEIGHT * 0.25 }}
        data-part="builder-port-label"
        data-port="then"
      >
        {t('app.workflow.builder.edge.then')}
      </span>
      <DotHandle id={ELSE_HANDLE} kind="source" colour={colour} top={`${CONDITION_CARD_HEIGHT * 0.75}px`} />
      <span
        className="absolute right-5 flex -translate-y-1/2 items-center gap-1 text-[11px] text-[color:var(--text-2)]"
        style={{ top: CONDITION_CARD_HEIGHT * 0.75 }}
        data-part="builder-port-label"
        data-port="else"
      >
        {t('app.workflow.builder.edge.else')}
      </span>
    </CardChrome>
  )
}
