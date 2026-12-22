import { countedCreditHalves, type Plan } from '@study-plan/shared'
import type { ModuleGroupInfo } from './semester-column.tsx'

/** Each semester's number as a Fachsemester, counted like graduationForecast: leave semesters have none. */
export function subjectSemesters(plan: Pick<Plan, 'semesters'>): (number | null)[] {
  let count = 0
  return plan.semesters.map((semester) => {
    if (semester.kind === 'leave') return null
    count += 1
    return count
  })
}

/** The first area that lists the module; it also gives the module its colour (moduleTone). */
export const areaOf = (plan: Pick<Plan, 'areas'>, code: string) =>
  plan.areas.find((area) => area.moduleCodes.includes(code))

/** A to Z, then 10, 11 and so on: tells areas apart without their colour, which also repeats after eight areas. */
export function areaMark(plan: Pick<Plan, 'areas'>, areaId: string | undefined): string {
  const index = plan.areas.findIndex((area) => area.id === areaId)
  return index < 0 ? '' : (index + 10).toString(36).toUpperCase()
}

/** Options planned together, by module code. The group counts once, so its members' credits don't add up to the total. */
export function moduleGroupInfos(plan: Plan): Map<string, ModuleGroupInfo> {
  const counted = countedCreditHalves(plan)
  return new Map(
    (plan.moduleGroups ?? []).flatMap((group) => {
      const info = {
        size: group.codes.length,
        credits: group.codes.reduce((sum, code) => sum + (counted.get(code) ?? 0), 0) / 2,
      }
      return group.codes.map((code) => [code, info] as const)
    }),
  )
}
