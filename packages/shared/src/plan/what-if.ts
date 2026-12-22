import { computeOverall, type ModuleRecord } from '../engine/compute.ts'
import { isModulePassed } from '../engine/progress.ts'
import { gradeToTenths, toHalves } from '../engine/units.ts'
import type { GradeRules } from '../schema/rules.ts'
import { countedCreditHalves } from './counted-credits.ts'
import { countsForDegree, type Plan, planGradeRules } from './plan.ts'

export interface WhatIfTarget {
  grade: number
  reachable: boolean
  /**
   * The worst grade that, written in every open module, still reaches the target, as does every better one down to
   * the best that reaches it.
   * Null when the target is unreachable or nothing is open.
   */
  requiredGrade: number | null
}

export interface WhatIfAnalysis {
  /** Graded modules that count, are planned in a semester and are not passed yet. */
  openCodes: string[]
  openCredits: number
  current: string | null
  /** The best overall grade with the same passing grade in every open module, usually the best grade. */
  bestCase: string | null
  /** The worst overall grade with the same passing grade in every open module, usually a bare pass. */
  worstCase: string | null
  target: WhatIfTarget | null
}

/** "1.65" -> 165. Engine values have at most two decimals. */
const toHundredths = (value: string): number => {
  const [whole = '0', fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2))
}

/** The passing grades to offer and to compute with, best first: the usual steps, or every grade without them. */
export function passingGrades(rules: Pick<GradeRules, 'standardGrades' | 'allowedValues' | 'passThreshold'>) {
  const passing = (grades: readonly number[]) =>
    [...new Set(grades)].filter((grade) => grade <= rules.passThreshold).sort((a, b) => a - b)
  const standard = passing(rules.standardGrades ?? [])
  return standard.length > 0 ? standard : passing(rules.allowedValues)
}

/**
 * Runs the real grade engine on hypothetical results, so truncation, groups and best-of rules all apply.
 * Assumes the same grade in every open module, which gives a clear answer to "what do I need on average".
 */
export function analyzeWhatIf(plan: Plan, targetGrade?: number): WhatIfAnalysis {
  const rules = planGradeRules(plan)
  const placed = new Set(plan.semesters.flatMap((semester) => semester.moduleCodes))
  // As in summarizePlan: self-study modules don't count and a group of undecided options counts once.
  const counting = plan.modules.filter(countsForDegree)
  const counted = countedCreditHalves(plan)
  const open = counting.filter(
    (module) =>
      module.grading === 'graded' &&
      module.countsTowardAverage &&
      placed.has(module.code) &&
      counted.get(module.code) === toHalves(module.credits) &&
      !isModulePassed(module, plan.rules),
  )
  const openCodes = new Set(open.map((module) => module.code))

  const withUniformGrade = (grade: number) =>
    computeOverall(
      rules,
      counting.map(
        (module): ModuleRecord =>
          openCodes.has(module.code)
            ? { ...module, attempts: [{ attemptNo: 1, result: 'passed', grade }] }
            : module,
      ),
      plan.rules.allowedValues,
    ).value

  const current = computeOverall(rules, counting, plan.rules.allowedValues).value
  const hasOpen = open.length > 0
  // Every grade is tried: with dropped or best-of grades the overall grade can improve while the open one gets worse.
  const outcomes = hasOpen
    ? passingGrades(plan.rules).map((grade) => ({ grade, value: withUniformGrade(grade) }))
    : []
  const byValue = outcomes
    .map((outcome) => outcome.value)
    .filter((value) => value !== null)
    .sort((a, b) => toHundredths(a) - toHundredths(b))

  let target: WhatIfTarget | null = null
  if (targetGrade !== undefined) {
    const goal = gradeToTenths(targetGrade) * 10
    const meets = (value: string | null) => value !== null && toHundredths(value) <= goal
    if (!hasOpen) {
      target = { grade: targetGrade, reachable: meets(current), requiredGrade: null }
    } else {
      const first = outcomes.findIndex((outcome) => meets(outcome.value))
      const miss = outcomes.findIndex((outcome, index) => index > first && !meets(outcome.value))
      const requiredGrade = first === -1 ? null : (outcomes.at(miss === -1 ? -1 : miss - 1)?.grade ?? null)
      target = { grade: targetGrade, reachable: requiredGrade !== null, requiredGrade }
    }
  }

  return {
    openCodes: [...openCodes],
    openCredits: open.reduce((sum, module) => sum + toHalves(module.credits), 0) / 2,
    current,
    bestCase: byValue[0] ?? current,
    worstCase: byValue.at(-1) ?? current,
    target,
  }
}
