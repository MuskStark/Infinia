import type { ReactNode } from 'react'
import { format } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import type { LessonDetailView, LessonView } from './types.js'

export interface LessonDetailProps {
  dict: Dictionary
  /** The row the user clicked; the header shows it while the detail is loading. */
  lesson: LessonView
  detail: LessonDetailView | null
  loading: boolean
  error: string | null
  onBack(): void
}

/** 课程详情 (specs/happylearning R13–R14, 界面): header `<name> · <progress>%`, one row
 * per courseware with the learned/total seconds (— when the platform said nothing) and
 * 已完成 or the raw percent. Purely presentational — the App owns the fetch. */
export function LessonDetail({ dict, lesson, detail, loading, error, onBack }: LessonDetailProps): ReactNode {
  const name = detail === null ? lesson.name : detail.name
  const progress = detail === null ? null : detail.progress
  const header = `${name} · ${progress === null ? dict['common.dash'] : `${progress}%`}`
  return (
    <section className="ln-card">
      <div className="ln-row">
        <button type="button" className="ln-btn ln-btn-sm" onClick={onBack}>
          {dict['common.back']}
        </button>
        <p className="ln-card-title">{header}</p>
      </div>
      {loading ? <p className="ln-empty">{dict['detail.loading']}</p> : null}
      {error !== null && (
        <p className="ln-alert" role="alert">
          {error}
        </p>
      )}
      {!loading && error === null && detail !== null && detail.coursewares.length === 0 ? (
        <p className="ln-empty">{dict['detail.empty']}</p>
      ) : null}
      {detail !== null
        ? detail.coursewares.map(item => (
            <div key={item.coursewareId} className="ln-courseware">
              <span className="ln-courseware-name">{item.name}</span>
              <span className="ln-grow">
                {format(dict['detail.learned'], {
                  learned: secondsText(item.learnedSeconds, dict),
                  total: secondsText(item.durationSeconds, dict),
                })}
              </span>
              <OutcomeChip dict={dict} passed={item.passed} progress={item.progress} />
            </div>
          ))
        : null}
    </section>
  )
}

function secondsText(value: number | null, dict: Dictionary): string {
  return value === null ? dict['common.dash'] : String(value)
}

/** 已完成 when the platform passed the courseware, else the percent, else —. */
function OutcomeChip(props: { dict: Dictionary; passed: LessonView['isPassed']; progress: number | null }): ReactNode {
  const { dict, passed, progress } = props
  if (passed === 1 || passed === '1' || passed === true) {
    return <span className="ln-chipstatus is-ok">{dict['detail.completed']}</span>
  }
  if (progress !== null) {
    return <span className="ln-chipstatus">{`${progress}%`}</span>
  }
  return <span className="ln-chipstatus">{dict['common.dash']}</span>
}
