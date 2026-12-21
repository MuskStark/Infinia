import type { ReactNode } from 'react'
import { format } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import type { ProgressView } from './types.js'

export interface ProgressCardsProps {
  dict: Dictionary
  /** Null until the first successful `learning_progress` — the unloaded state. */
  progress: ProgressView | null
}

/** The two progress cards (specs/happylearning 界面): `<已修> / <要求> 学时`, a bar,
 * `<n>% 完成`, and the status — 已达标 once total ≥ goal > 0, otherwise 剩余 x.x.
 * The platform's own ispass wording rides along verbatim as a caption (R10). */
export function ProgressCards({ dict, progress }: ProgressCardsProps): ReactNode {
  return (
    <div className="ln-progress-grid">
      <ProgressCard
        dict={dict}
        title={dict['progress.major']}
        total={progress === null ? 0 : progress.majorTotal}
        goal={progress === null ? 0 : progress.majorGoal}
        passed={progress === null ? null : progress.majorPassed}
      />
      <ProgressCard
        dict={dict}
        title={dict['progress.elective']}
        total={progress === null ? 0 : progress.electiveTotal}
        goal={progress === null ? 0 : progress.electiveGoal}
        passed={progress === null ? null : progress.electivePassed}
      />
    </div>
  )
}

function ProgressCard(props: { dict: Dictionary; title: string; total: number; goal: number; passed: string | null }): ReactNode {
  const { dict, title, total, goal, passed } = props
  const reached = goal > 0 && total >= goal
  const percent = goal > 0 ? Math.round((total / goal) * 100) : 0
  const remain = Math.max(0, goal - total).toFixed(1)
  const chip = reached ? dict['progress.done'] : format(dict['progress.remain'], { n: remain })
  return (
    <section className="ln-card">
      <p className="ln-card-title">{title}</p>
      <p className="ln-progress-num">{format(dict['progress.hours'], { total: total.toFixed(1), goal: goal.toFixed(1) })}</p>
      <div className="ln-progress">
        <div className="ln-progress-fill" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
      <div className="ln-progress-meta">
        <span className="ln-mut">{format(dict['progress.percent'], { n: percent })}</span>
        <span className={`ln-chipstatus${reached ? ' is-ok' : ''}`}>{chip}</span>
      </div>
      {/* The platform's own pass text; skipped when it only repeats the chip. */}
      {passed !== null && passed !== chip && <p className="ln-cap">{passed}</p>}
    </section>
  )
}
