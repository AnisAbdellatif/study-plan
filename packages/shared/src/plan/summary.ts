import { computeOverall, type OverallResult } from '../engine/compute.ts'
import { isModulePassed } from '../engine/progress.ts'
import { toHalves } from '../engine/units.ts'
import { heldBackModuleCodes, inactiveAreaIds } from './area-choices.ts'
import { countedCreditHalves } from './counted-credits.ts'
import { placeholderCredits } from './placeholders.ts'
import { countsForDegree, type Plan, type PlanSemester, planGradeRules } from './plan.ts'
import { addTerms, formatTerm, type Term } from './terms.ts'

/** Default per-semester load warning bounds in credits. Presets will be able to override them. */
export const LOAD_THRESHOLDS = { low: 20, high: 36 } as const

export type SemesterLoad = 'empty' | 'low' | 'ok' | 'high'

export interface SemesterSummary {
  id: string
  number: number
  term: Term
  label: string
  kind: PlanSemester['kind']
  credits: number
  /** Estimated credits of the placeholders in this semester. */
  placeholderCredits: number
  placeholders: number
  load: SemesterLoad
}

export interface AreaSummary {
  id: string
  name: string
  minCredits: number
  maxCredits?: number
  earnedCredits: number
  plannedCredits: number
  /** Estimated credits of placeholders for this area, not included in `plannedCredits`. */
  placeholderCredits: number
}

export interface PlanSummary {
  overall: OverallResult
  credits: { earned: number; planned: number; required: number }
  semesters: SemesterSummary[]
  areas: AreaSummary[]
}

const loadFor = (credits: number, kind: PlanSemester['kind']): SemesterLoad => {
  if (credits === 0) return 'empty'
  // A part-time semester carries about half the workload.
  const factor = kind === 'part_time' ? 0.5 : 1
  if (credits < LOAD_THRESHOLDS.low * factor) return 'low'
  if (credits > LOAD_THRESHOLDS.high * factor) return 'high'
  return 'ok'
}

export function summarizePlan(plan: Plan): PlanSummary {
  // Self-study modules count nowhere and a group of undecided options counts once; the credits below say so.
  const creditHalves = countedCreditHalves(plan)
  const passed = new Set(plan.modules.filter((m) => isModulePassed(m, plan.rules)).map((m) => m.code))
  // A passed module counts as planned wherever it is, also among the unplanned modules, as in validatePlan.
  const planned = new Set([...plan.semesters.flatMap((s) => s.moduleCodes), ...passed])
  const sum = (codes: Iterable<string>) => {
    let halves = 0
    for (const code of codes) halves += creditHalves.get(code) ?? 0
    return halves / 2
  }

  const estimates = placeholderCredits(plan)
  const codesOf = new Map(plan.areas.map((area) => [area.id, area.moduleCodes]))
  const inactive = inactiveAreaIds(plan)
  const heldBack = heldBackModuleCodes(plan.areas, plan)

  return {
    overall: computeOverall(
      planGradeRules(plan),
      plan.modules.filter(countsForDegree),
      plan.rules.allowedValues,
    ),
    credits: { earned: sum(passed), planned: sum(planned), required: plan.preset.totalCredits },
    semesters: plan.semesters.map((semester, index) => {
      const term = addTerms(plan.startTerm, index)
      const credits = sum(semester.moduleCodes)
      const placeholderIds = semester.moduleCodes.filter((code) => estimates.has(code))
      const estimated = placeholderIds.reduce((total, id) => total + toHalves(estimates.get(id) ?? 0), 0) / 2
      return {
        id: semester.id,
        number: index + 1,
        term,
        label: formatTerm(term),
        kind: semester.kind,
        credits,
        placeholderCredits: estimated,
        placeholders: placeholderIds.length,
        load: loadFor(credits + estimated, semester.kind),
      }
    }),
    areas: plan.areas
      .map((area) => ({
        id: area.id,
        name: area.name,
        minCredits: area.minCredits,
        maxCredits: area.maxCredits,
        earnedCredits: sum(area.moduleCodes.filter((code) => passed.has(code))),
        plannedCredits: sum(area.moduleCodes.filter((code) => planned.has(code))),
        placeholderCredits:
          (plan.placeholders ?? [])
            .filter((placeholder) => placeholder.areaId === area.id)
            .reduce((total, placeholder) => total + toHalves(estimates.get(placeholder.id) ?? 0), 0) / 2,
      }))
      // Areas of a choice the student didn't pick, e.g. the other Nebenfächer, only show while they hold something
      // of their own: a module the picked area lists too belongs there.
      .filter(
        (area) =>
          !inactive.has(area.id) ||
          area.placeholderCredits > 0 ||
          sum((codesOf.get(area.id) ?? []).filter((code) => heldBack.has(code) && planned.has(code))) > 0,
      ),
  }
}
