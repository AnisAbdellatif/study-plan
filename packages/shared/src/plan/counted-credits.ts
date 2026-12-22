import { isModulePassed } from '../engine/progress.ts'
import { toHalves } from '../engine/units.ts'
import { countsForDegree, type Plan } from './plan.ts'

/**
 * Open modules and placeholders in semesters that are over. Nobody can pass them there any more, so they bring no
 * future credits until the student moves them to a later semester.
 */
export function lapsedCodes(
  plan: Pick<Plan, 'modules' | 'semesters' | 'rules'>,
  currentSemesterIndex: number | undefined,
): Set<string> {
  const past = plan.semesters.slice(0, Math.max(0, currentSemesterIndex ?? 0))
  const codes = new Set(past.flatMap((semester) => semester.moduleCodes))
  for (const module of plan.modules) {
    if (codes.has(module.code) && isModulePassed(module, plan.rules)) codes.delete(module.code)
  }
  return codes
}

/**
 * The credits each module brings to the plan, in halves: its own credits, except for modules the student only
 * learns (none) and for groups of options not decided yet. A group counts once: the passed members count in
 * full, and while none is passed its largest member stands for the whole group. `lapsed` modules bring nothing.
 */
export function countedCreditHalves(
  plan: Pick<Plan, 'modules' | 'moduleGroups' | 'rules'>,
  lapsed: ReadonlySet<string> = new Set(),
): Map<string, number> {
  const halves = new Map(
    plan.modules.map((module) => [
      module.code,
      countsForDegree(module) && !lapsed.has(module.code) ? toHalves(module.credits) : 0,
    ]),
  )
  const byCode = new Map(plan.modules.map((module) => [module.code, module]))
  for (const group of plan.moduleGroups ?? []) {
    const members = group.codes.filter((code) => byCode.has(code))
    const passed = new Set(
      members.filter((code) => {
        const module = byCode.get(code)
        return module !== undefined && isModulePassed(module, plan.rules)
      }),
    )
    // Taken is taken: every passed member counts, and the undecided rest of the group no longer does.
    const standIn =
      passed.size > 0
        ? null
        : members.reduce<string | null>(
            (best, code) =>
              best === null || (halves.get(code) ?? 0) > (halves.get(best) ?? 0) ? code : best,
            null,
          )
    for (const code of members) {
      if (!passed.has(code) && code !== standIn) halves.set(code, 0)
    }
  }
  return halves
}
