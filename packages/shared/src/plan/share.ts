import { detachFromGroup, type Plan } from './plan.ts'

/**
 * What a share link reveals: the plan's structure. Results, grades, exam dates, recognitions and the target grade
 * stay private; grades are encrypted in the browser and never readable on the server anyway. Stripping happens on
 * the server before anything leaves it, and this function is the single definition.
 *
 * Modules a programme update removed are left out: they are only there because the student has a result for them.
 */
export function toSharedPlan(plan: Plan): Plan {
  const { targetGrade: _targetGrade, ...current } = plan
  // An update takes them out of every area; a hand-edited file may not, and an area must not name unknown modules.
  const inArea = new Set(plan.areas.flatMap((area) => area.moduleCodes))
  const history = plan.modules.filter((module) => module.retired && !inArea.has(module.code))
  const hidden = new Set(history.map((module) => module.code))
  const visible = (codes: string[]) => codes.filter((code) => !hidden.has(code))
  const rest = [...hidden].reduce(detachFromGroup, current)
  return {
    ...rest,
    id: 'shared',
    semesters: plan.semesters.map((semester) => ({
      ...semester,
      moduleCodes: visible(semester.moduleCodes),
    })),
    backlog: visible(plan.backlog),
    // Recognition details (where and what the student studied before) are personal too.
    modules: plan.modules
      .filter((module) => !hidden.has(module.code))
      .map(({ examDate: _examDate, recognition: _recognition, retired: _retired, ...module }) => ({
        ...module,
        attempts: [],
      })),
  }
}

/** An independent copy of a shared plan for the student who opened the link. */
export function forkPlan(shared: Plan, options: { id: string; now: Date }): Plan {
  const timestamp = options.now.toISOString()
  return { ...toSharedPlan(shared), id: options.id, createdAt: timestamp, updatedAt: timestamp }
}
