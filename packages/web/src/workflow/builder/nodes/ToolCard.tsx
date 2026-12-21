/*
 * Tool node card (card E2): the tool name as title (the node label wins),
 * "N of M inputs set" as subtitle over the schema's required params, the
 * category's colour, and a red border when the tool is not in the catalog.
 */
import type { NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TARGET_HANDLE, SOURCE_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { titleCase } from '../humanize.js'
import { missingRequiredCount } from '../model.js'
import { useCanvasEnv } from './context.js'
import { CardChrome } from './CardChrome.js'
import { DotHandle } from './DotHandle.js'
import { WrenchIcon } from './icons.js'
import { nodeColorOf } from '../nodeColor.js'
import { requiredParams } from '../model.js'

export function ToolCard({ id, data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const node = data.node
  if (node.type !== 'tool') return null

  const tool = env.catalog.find((entry) => entry.name === node.tool)
  const unavailable = node.tool !== '' && tool === undefined
  const total = requiredParams(tool?.schema ?? null).length
  const missing = missingRequiredCount(node, env.catalog)
  const subtitle =
    node.tool === ''
      ? ''
      : t('app.workflow.builder.tool.inputsSet', { set: total - missing, total })
  const title = node.label !== undefined && node.label !== '' ? node.label
    : node.tool === '' ? t('app.workflow.builder.kind.tool')
    : titleCase(tool?.title ?? node.tool)

  return (
    <CardChrome
      nodeId={id}
      kind="tool"
      colour={nodeColorOf(node, env.catalog)}
      selected={selected === true}
      height={76}
      icon={<WrenchIcon />}
      title={title}
      subtitle={subtitle}
      missingCount={missing}
      runState={env.runStates.get(id)}
      unavailable={unavailable}
    >
      <DotHandle id={TARGET_HANDLE} kind="target" colour={nodeColorOf(node, env.catalog)} />
      <DotHandle id={SOURCE_HANDLE} kind="source" colour={nodeColorOf(node, env.catalog)} />
    </CardChrome>
  )
}
