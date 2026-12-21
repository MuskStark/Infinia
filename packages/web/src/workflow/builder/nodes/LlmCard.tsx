/*
 * AI generation node card (card E2): the brain badge, the node label (or
 * "AI generation"), the prompt's first line as subtitle (or "No prompt yet").
 */
import type { NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TARGET_HANDLE, SOURCE_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { missingRequiredCount } from '../model.js'
import { useCanvasEnv } from './context.js'
import { CardChrome } from './CardChrome.js'
import { DotHandle } from './DotHandle.js'
import { BrainIcon } from './icons.js'
import { nodeColorOf } from '../nodeColor.js'

export function LlmCard({ id, data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const node = data.node
  if (node.type !== 'llm') return null

  const missing = missingRequiredCount(node, env.catalog)
  const firstLine = node.prompt.split('\n', 1)[0] ?? ''
  const subtitle = node.prompt.trim() === '' ? t('app.workflow.builder.llm.noPrompt') : firstLine
  const title = node.label !== undefined && node.label !== '' ? node.label : t('app.workflow.builder.kind.llm')
  const colour = nodeColorOf(node, env.catalog)

  return (
    <CardChrome
      nodeId={id}
      kind="llm"
      colour={colour}
      selected={selected === true}
      height={76}
      icon={<BrainIcon />}
      title={title}
      subtitle={subtitle}
      missingCount={missing}
      runState={env.runStates.get(id)}
    >
      <DotHandle id={TARGET_HANDLE} kind="target" colour={colour} />
      <DotHandle id={SOURCE_HANDLE} kind="source" colour={colour} />
    </CardChrome>
  )
}
