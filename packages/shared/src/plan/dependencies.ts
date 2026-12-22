import { prerequisiteCodes } from '../schema/preset.ts'
import type { Plan, PlanModule } from './plan.ts'

/** Modules that list `code` among their binding prerequisites, alone or as one of several choices. */
export function dependentModules(plan: Pick<Plan, 'modules'>, code: string): PlanModule[] {
  return plan.modules.filter(
    (module) =>
      !module.retired &&
      (module.prerequisites ?? []).some((prerequisite) => prerequisiteCodes(prerequisite).includes(code)),
  )
}

/**
 * True when `module` accepts `code` only as one of several choices, so another module does as well. "Required for"
 * would be too strong then.
 */
export function isAlternativePrerequisite(module: Pick<PlanModule, 'prerequisites'>, code: string): boolean {
  const naming = (module.prerequisites ?? []).filter((prerequisite) =>
    prerequisiteCodes(prerequisite).includes(code),
  )
  return naming.length > 0 && naming.every((prerequisite) => typeof prerequisite !== 'string')
}
