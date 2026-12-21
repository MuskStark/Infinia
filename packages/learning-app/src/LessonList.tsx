import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useLearningBridge } from './bridge/react.js'
import { errorText } from './errors.js'
import { format } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import { asLessonsPage, type LessonKind, type LessonView, type LessonsPageView } from './types.js'

/** The platform's own page size, fixed by R11. */
const PAGE_SIZE = 16

export interface LessonListProps {
  dict: Dictionary
  /** A row click hands the lesson and the active kind to the detail screen. */
  onOpen(lesson: LessonView, kind: LessonKind): void
  /** Bumped by the host screen when the App becomes fully configured; the list loads again. */
  reloadKey?: number
}

/** 02 / 课程列表 (specs/happylearning R11–R12, 界面): a read-only, 16-per-page browser
 * for the two kinds. A failing load reports and keeps the rows already on screen. */
export function LessonList({ dict, onOpen, reloadKey }: LessonListProps): ReactNode {
  const bridge = useLearningBridge()
  const [kind, setKind] = useState<LessonKind>('major')
  const [page, setPage] = useState(1)
  const [pageView, setPageView] = useState<LessonsPageView | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (atKind: LessonKind, atPage: number): Promise<void> => {
      setLoading(true)
      const answer = await bridge.lessons({ kind: atKind, page: atPage })
      setLoading(false)
      if (!answer.ok) {
        setError(errorText(dict, answer))
        return
      }
      setError(null)
      setPageView(asLessonsPage(answer.data))
    },
    [bridge, dict],
  )

  // The kind, the page and the host's "configured now" signal are the fetch
  // triggers; the effect keeps one path.
  useEffect(() => {
    void load(kind, page)
  }, [load, kind, page, reloadKey])

  function switchKind(next: LessonKind): void {
    if (next === kind) return
    setKind(next)
    setPage(1)
  }

  const items = pageView === null ? [] : pageView.items
  const totalCount = pageView === null ? null : pageView.totalCount
  const canNext = items.length >= PAGE_SIZE && (totalCount === null || page * PAGE_SIZE < totalCount)

  return (
    <section className="ln-card">
      <p className="ln-card-title">{dict['section.lessons']}</p>
      <div className="ln-row">
        <span className="ln-seg" role="group" aria-label={dict['section.lessons']}>
          <KindButton dict={dict} kind="major" active={kind === 'major'} onClick={switchKind} />
          <KindButton dict={dict} kind="elective" active={kind === 'elective'} onClick={switchKind} />
        </span>
        {loading ? <span className="ln-sub">{dict['common.loading']}</span> : null}
      </div>

      {items.length === 0 && error === null && !loading ? <p className="ln-empty">{dict['lessons.empty']}</p> : null}
      {items.length > 0 ? (
        <table className="ln-table">
          <thead>
            <tr>
              <th>{dict['lessons.course']}</th>
              <th>{dict['lessons.hours']}</th>
              <th>{dict['lessons.status']}</th>
            </tr>
          </thead>
          <tbody>
            {items.map(item => (
              <tr key={item.lessonId} className="ln-row-click" onClick={() => onOpen(item, kind)}>
                <td>{item.name}</td>
                <td>{item.classHour.toFixed(1)}</td>
                <td>
                  <StatusChip dict={dict} passed={item.isPassed} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <div className="ln-pager">
        <button type="button" className="ln-btn ln-btn-sm" disabled={page <= 1} onClick={() => setPage(Math.max(1, page - 1))}>
          {dict['common.previous']}
        </button>
        <span className="ln-pageinfo">{format(dict['common.page'], { page })}</span>
        <button type="button" className="ln-btn ln-btn-sm" disabled={!canNext} onClick={() => setPage(page + 1)}>
          {dict['common.next']}
        </button>
      </div>

      {error !== null && (
        <p className="ln-alert" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

function KindButton(props: { dict: Dictionary; kind: LessonKind; active: boolean; onClick(kind: LessonKind): void }): ReactNode {
  const { dict, kind, active, onClick } = props
  const label = kind === 'major' ? dict['lessons.kindMajor'] : dict['lessons.kindElective']
  return (
    <button type="button" className={`ln-seg-btn${active ? ' is-on' : ''}`} aria-pressed={active} onClick={() => onClick(kind)}>
      {label}
    </button>
  )
}

/** 已通过 / 未通过 / — from whatever the platform put in `ispass` (R12). */
function StatusChip(props: { dict: Dictionary; passed: LessonView['isPassed'] }): ReactNode {
  const { dict, passed } = props
  if (passed === 1 || passed === '1' || passed === true) {
    return (
      <span className="ln-chipstatus is-ok">{dict['lessons.passed']}</span>
    )
  }
  if (passed === 0 || passed === '0' || passed === false) {
    return (
      <span className="ln-chipstatus is-bad">{dict['lessons.failed']}</span>
    )
  }
  return <span className="ln-chipstatus">{dict['common.dash']}</span>
}
