/*
 * Start node card (card E2): the play badge, the node label (or "Start"),
 * and one row per run-time input below the header — a type-coloured dot,
 * the field's label (or id) and a "Required" tag; "No run-time inputs"
 * when the start defines none. Height 76 + 20 per input row (adapter).
 */
import type { NodeProps } from '@xyflow/react'
import type { WorkflowGraphFieldDef } from '@infinia/v2-protocol'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SOURCE_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { TYPE_COLORS } from '../model.js'
import { useCanvasEnv } from './context.js'
import { CardChrome } from './CardChrome.js'
import { DotHandle } from './DotHandle.js'
import { PlayIcon } from './icons.js'
import { nodeColorOf } from '../nodeColor.js'

/** The nine field types project onto the TYPE_COLORS vocabulary. */
const INPUT_DOT_COLOR: Record<WorkflowGraphFieldDef['type'], string> = {
  string: TYPE_COLORS.string,
  text: TYPE_COLORS.string,
  number: TYPE_COLORS.number,
  boolean: TYPE_COLORS.boolean,
  choice: TYPE_COLORS.string,
  file: TYPE_COLORS.file,
  directory: TYPE_COLORS.directory,
  array: TYPE_COLORS.array,
  object: TYPE_COLORS.object,
}

export function StartCard({ id, data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const env = useCanvasEnv()
  const node = data.node
  if (node.type !== 'start') return null

  const colour = nodeColorOf(node, env.catalog)
  const title = node.label !== undefined && node.label !== '' ? node.label : t('app.workflow.builder.kind.start')
  const height = 76 + node.inputs.length * 20

  return (
    <CardChrome
      nodeId={id}
      kind="start"
      colour={colour}
      selected={selected === true}
      height={height}
      icon={<PlayIcon />}
      title={title}
      subtitle={node.inputs.length === 0 ? t('app.workflow.builder.start.noInputs') : undefined}
      missingCount={0}
      runState={env.runStates.get(id)}
    >
      {/* The start node has no input: nothing may run before it. */}
      <DotHandle id={SOURCE_HANDLE} kind="source" colour={colour} />
      <span className="absolute inset-x-3 bottom-1 flex flex-col">
        {node.inputs.map((input) => (
          <span
            key={input.id}
            data-part="builder-start-row"
            className="flex h-5 items-center gap-1.5 text-[12px] leading-none text-[color:var(--text-2)]"
          >
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: INPUT_DOT_COLOR[input.type] }}
            />
            <span className="min-w-0 truncate">{input.label !== '' ? input.label : input.id}</span>
            {input.required ? (
              <span className="ml-auto shrink-0 rounded-full bg-[color:var(--bg-muted)] px-1.5 text-[10px] leading-4 text-[color:var(--text-2)]">
                {t('app.workflow.builder.start.required')}
              </span>
            ) : null}
          </span>
        ))}
      </span>
    </CardChrome>
  )
}
