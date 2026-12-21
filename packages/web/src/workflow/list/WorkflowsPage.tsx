/*
 * Workflow list page (card F3.1, /workflows; visual source the ui-v1 mockup (archived outside the repository)
 * screens/wf-list-light.png): the secondary list bar beside the content area
 * with its four top actions (R2) — search (filters the list bar), create
 * empty, import `.ipk`, and the template shelf — plus the recent-runs table
 * assembled from each workflow's latest run (接口表: the per-row limit=1
 * queries). The three client import gates run before any request (R4):
 * not-JSON and version-mismatch toast locally, only a compiling document
 * reaches POST /workflows/import, whose 422 UNKNOWN_TOOL entries become the
 * missing-tools toast with tool names and node labels (E5).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ApiError, getPlatform, type Api } from '@infinia/v2-client'
import type {
  Run,
  Workflow,
  WorkflowDocument,
  WorkflowGraph,
  WorkflowTemplate,
  WorkflowTemplateList,
} from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { ContentColumn } from '../../app/ContentColumn.js'
import { PageScroll } from '../../app/PageScroll.js'
import { formatDuration, formatRunStartTime, judgeImportDocument, runBadgeClass, runStatusLabelKey, unknownToolDiagnostics } from './runStatus.js'
import { templateDescriptionKey, templateTitleKey } from './templateNames.js'
import { CreateWorkflowCard } from './CreateWorkflowCard.js'
import { requireWorkflowApi, useWorkflowListData, WORKFLOW_TEMPLATES_QUERY_KEY, WORKFLOWS_QUERY_KEY } from './useWorkflowList.js'
import { WorkflowListBar } from './WorkflowListBar.js'

export interface WorkflowsPageProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

/** The create-empty skeleton (接口表: `graph: 仅含 start 的骨架`). */
export const EMPTY_GRAPH: WorkflowGraph = {
  nodes: [{ id: 'start', type: 'start', inputs: [] }],
  edges: [],
}

const SEARCH_CLASS =
  'h-8 min-w-0 max-w-[360px] flex-1 rounded-[var(--r-md)] border border-[color:var(--border)] ' +
  'bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] ' +
  'placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ACTION_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--r-md)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const SECTION_TITLE_CLASS = 'text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]'

const TEMPLATE_CARD_CLASS =
  'flex min-w-0 flex-1 flex-col rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3.5 py-3'

const TABLE_HEAD_CLASS = 'px-2 pb-2 text-left text-[length:var(--fs-12)] font-normal text-[color:var(--text-3)]'

const TABLE_ROW_CLASS = 'border-t border-[color:var(--border)]'

const TABLE_CELL_CLASS = 'px-2 py-2 text-[length:var(--fs-13)] text-[color:var(--text)]'

interface RecentRunRow {
  workflow: Workflow
  run: Run
}

export function WorkflowsPage({ api: apiProp }: WorkflowsPageProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi

  const list = useWorkflowListData(api)
  const templatesQuery = useQuery<WorkflowTemplateList, ApiError>({
    queryKey: WORKFLOW_TEMPLATES_QUERY_KEY,
    enabled: api !== null,
    queryFn: ({ signal }) => requireWorkflowApi(api).workflows.listWorkflowTemplates({}, { signal }),
  })

  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState<CreateIntent | null>(null)

  const templates = templatesQuery.data?.items ?? []

  // R29: the built-in templates' titles/descriptions are i18n keys; unknown
  // ids fall back to the server resource's own text.
  const templateTitle = (template: WorkflowTemplate): string => {
    const key = templateTitleKey(template.id)
    return key !== null ? t(key) : template.name
  }
  const templateDescription = (template: WorkflowTemplate): string => {
    const key = templateDescriptionKey(template.id)
    return key !== null ? t(key) : template.description
  }

  const recentRows = useMemo<RecentRunRow[]>(() => {
    const rows: RecentRunRow[] = []
    for (const workflow of list.workflows) {
      const run = list.latestRuns.get(workflow.id)
      if (run !== undefined) rows.push({ workflow, run })
    }
    return rows.sort((a, b) => Date.parse(b.run.startedAt) - Date.parse(a.run.startedAt))
  }, [list.workflows, list.latestRuns])

  // Card E2: the row click and the 编辑 chip both land in the rebuilt
  // builder (`/workflows/$id/builder`).
  const openWorkflow = (workflowId: string): void => {
    void navigate({ to: '/workflows/$id/builder', params: { id: workflowId } })
  }

  /** R22: the row's 编辑 enters the builder. */
  const editWorkflow = (workflowId: string): void => {
    void navigate({ to: '/workflows/$id/builder', params: { id: workflowId } })
  }

  const refreshList = (): void => {
    void queryClient.invalidateQueries({ queryKey: WORKFLOWS_QUERY_KEY })
  }

  /** E6/R2: the confirm of the inline card creates the workflow and opens it. */
  const confirmCreate = (name: string): void => {
    if (api === null || busy) return
    setBusy(true)
    const body = creating?.graph !== undefined
      ? { name, graph: creating.graph }
      : { name, graph: EMPTY_GRAPH }
    api.workflows
      .createWorkflow(body)
      .then((created) => {
        setBusy(false)
        setCreating(null)
        refreshList()
        openWorkflow(created.id)
      })
      .catch(() => {
        setBusy(false)
        toast.error(t('app.workflow.create.failed'))
      })
  }

  /**
   * The import flow (R4). The platform is resolved at event time: the page
   * must render in bare previews and route tests without a provider mounted.
   */
  const importFromFile = async (): Promise<void> => {
    const platform = getPlatform()
    const files = await platform.pickFiles({ multiple: false, accept: ['.ipk', 'application/json'] })
    const file = files[0]
    if (file === undefined) return
    const text = await file.text()
    const judgment = judgeImportDocument(text)
    if (judgment.outcome === 'not-json') {
      toast.error(t('app.workflow.import.notJson'))
      return
    }
    if (judgment.outcome === 'bad-version') {
      toast.error(t('app.workflow.import.badVersion', { found: judgment.detected }))
      return
    }
    if (api === null) return
    // The parsed file is JSON by construction; the assertion only narrows the
    // passthrough type the protocol hands to `graph`.
    const document: WorkflowDocument = {
      kind: judgment.document.kind,
      specVersion: judgment.document.specVersion,
      name: judgment.document.name,
      graph: judgment.document.graph as WorkflowDocument['graph'],
    }
    try {
      const created = await api.workflows.importWorkflow(document)
      refreshList()
      toast.success(t('app.workflow.import.success', { name: created.name }))
      openWorkflow(created.id)
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        const tools = unknownToolDiagnostics(error.details)
        if (tools.length > 0) {
          const listed = tools
            .map((entry) => t('app.workflow.import.unknownToolEntry', { tool: entry.tool, node: entry.node }))
            .join('、')
          toast.error(t('app.workflow.import.unknownTool', { tools: listed }))
        } else {
          toast.error(t('app.workflow.import.uncompilable'))
        }
      } else {
        toast.error(t('app.workflow.import.failed'))
      }
    }
  }

  const rows = list.workflows.map((workflow) => ({
    workflow,
    latestRun: list.latestRuns.get(workflow.id),
  }))

  return (
    // Card U19 (specs/web R118): the page clips inside the shell — the list
    // bar and the content section own their internal scrolling already.
    <PageScroll data-page="workflows" clip className="flex">
      <WorkflowListBar
        rows={rows}
        loading={list.loading}
        error={list.error !== null}
        onRetry={list.reload}
        activeId={null}
        filter={filter}
        onSelect={openWorkflow}
        onNew={() => {
          setCreating({})
        }}
        onEdit={editWorkflow}
      />
      {/* R129 (E247): the content area is the shared content column — the
          same padding, unbounded beside the list bar. */}
      <ContentColumn width="fill" aria-label={t('app.workflow.content.aria')}>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            data-part="workflow-search"
            value={filter}
            placeholder={t('app.workflow.list.search')}
            aria-label={t('app.workflow.list.search')}
            onChange={(event) => {
              setFilter(event.target.value)
            }}
            className={SEARCH_CLASS}
          />
          <div className="ml-auto flex items-center gap-2">
            {/* R105 (card U13): 定时任务 left the nav rail — the workflows
                header carries the page entry (the command palette keeps
                its own). */}
            <Link to="/schedules" data-part="schedules-link" className={ACTION_BUTTON_CLASS}>
              {t('app.nav.schedules')}
            </Link>
            <button
              type="button"
              data-part="workflow-new"
              onClick={() => {
                setCreating({})
              }}
              className={ACTION_BUTTON_CLASS}
            >
              {t('app.workflow.list.new')}
            </button>
            <button
              type="button"
              data-part="workflow-import"
              onClick={() => {
                void importFromFile()
              }}
              className={ACTION_BUTTON_CLASS}
            >
              {t('app.workflow.list.import')}
            </button>
          </div>
        </div>

        {creating !== null ? (
          <CreateWorkflowCard
            initialName={creating.templateName ?? ''}
            templateName={creating.templateName}
            busy={busy}
            onConfirm={confirmCreate}
            onCancel={() => {
              setCreating(null)
            }}
          />
        ) : null}

        <section data-part="workflow-templates" className="mt-7">
          <h2 className={SECTION_TITLE_CLASS}>{t('app.workflow.templates.title')}</h2>
          {templates.length === 0 ? (
            <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
              {t('app.workflow.templates.empty')}
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-3">
              {templates.map((template) => (
                <div key={template.id} data-part="template-card" data-template-id={template.id} className={TEMPLATE_CARD_CLASS}>
                  <p className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">{templateTitle(template)}</p>
                  <p className="mt-1 text-[length:var(--fs-13)] leading-5 text-[color:var(--text-2)]">{templateDescription(template)}</p>
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      data-part="template-use"
                      onClick={() => {
                        setCreating({ graph: template.graph, templateName: templateTitle(template) })
                      }}
                      className="h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
                    >
                      {t('app.workflow.templates.use')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section data-part="workflow-recent" className="mt-7">
          <h2 className={SECTION_TITLE_CLASS}>{t('app.workflow.recent.title')}</h2>
          {recentRows.length === 0 ? (
            <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
              {t('app.workflow.recent.empty')}
            </p>
          ) : (
            <table className="mt-2 w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={TABLE_HEAD_CLASS}>{t('app.workflow.recent.workflow')}</th>
                  <th scope="col" className={TABLE_HEAD_CLASS}>{t('app.workflow.recent.startedAt')}</th>
                  <th scope="col" className={TABLE_HEAD_CLASS}>{t('app.workflow.recent.status')}</th>
                  <th scope="col" className={TABLE_HEAD_CLASS}>{t('app.workflow.recent.duration')}</th>
                </tr>
              </thead>
              <tbody>
                {recentRows.map((row) => (
                  <tr
                    key={row.run.id}
                    data-part="recent-run-row"
                    data-run-id={row.run.id}
                    data-status={row.run.status}
                    className={TABLE_ROW_CLASS}
                  >
                    <td className={TABLE_CELL_CLASS}>{row.workflow.name}</td>
                    <td className={TABLE_CELL_CLASS}>{formatRunStartTime(t, row.run.startedAt)}</td>
                    <td className={TABLE_CELL_CLASS}>
                      <span
                        data-part="recent-run-status"
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-[1px] text-[length:var(--fs-12)] ${runBadgeClass(row.run.status)}`}
                      >
                        {t(runStatusLabelKey(row.run.status))}
                      </span>
                    </td>
                    <td className={TABLE_CELL_CLASS}>{formatDuration(t, runTotalDuration(row.run))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </ContentColumn>
    </PageScroll>
  )
}

interface CreateIntent {
  /** The template graph when instantiating; undefined creates the skeleton. */
  graph?: WorkflowGraph
  templateName?: string | undefined
}

/** Finished runs report their wall time; active runs show a live dash here. */
function runTotalDuration(run: Run): number | null {
  if (run.finishedAt === undefined) return null
  return Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt))
}
