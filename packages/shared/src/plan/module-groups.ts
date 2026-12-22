import { findModule, moveModule, PlanError } from './operations.ts'
import { choiceOptionCodes } from './placeholders.ts'
import { detachFromGroup, type ModuleGroup, type Plan } from './plan.ts'

const groupOf = (plan: Pick<Plan, 'moduleGroups'>, code: string): ModuleGroup | undefined =>
  plan.moduleGroups?.find((group) => group.codes.includes(code))

/** The group a module belongs to, if any. */
export const moduleGroupOf = (plan: Pick<Plan, 'moduleGroups'>, code: string): ModuleGroup | undefined =>
  groupOf(plan, code)

/**
 * Modules that may join a selection for grouping: planned options of an area that holds the whole selection, in any
 * semester. A module can belong to several areas.
 * Modules of one existing group can join too, which extends that group; a second group can't. With nothing
 * selected yet, every planned option is selectable.
 */
export function groupableCodes(plan: Plan, selected: readonly string[]): Set<string> {
  const planned = new Set(plan.semesters.flatMap((semester) => semester.moduleCodes))
  const groups = new Map(
    (plan.moduleGroups ?? []).flatMap((group) => group.codes.map((code) => [code, group])),
  )
  const areas = [...choiceOptionCodes(plan).values()].map(
    (codes) => new Set(codes.filter((code) => planned.has(code))),
  )
  const selectedGroup = selected.map((code) => groups.get(code)).find((group) => group !== undefined)
  // The rest of the group comes along, except for members that are no options any more, e.g. after an update.
  const needed = [
    ...selected,
    ...(selectedGroup?.codes ?? []).filter((code) => areas.some((codes) => codes.has(code))),
  ]
  const result = new Set<string>()
  for (const codes of areas) {
    if (!needed.every((code) => codes.has(code))) continue
    for (const code of codes) {
      const group = groups.get(code)
      if (group && selectedGroup !== undefined && group.id !== selectedGroup.id) continue
      result.add(code)
    }
  }
  return result
}

const newGroupId = (plan: Plan): string => {
  const taken = new Set((plan.moduleGroups ?? []).map((group) => group.id))
  let index = (plan.moduleGroups ?? []).length + 1
  while (taken.has(`group-${index}`)) index++
  return `group-${index}`
}

/**
 * Groups the selected options. They stay in the semesters they are planned in. When some of them already form
 * a group, the others join it; otherwise a new group starts.
 */
export function groupModuleCodes(plan: Plan, codes: readonly string[]): Plan {
  const unique = [...new Set(codes)]
  for (const code of unique) findModule(plan, code)
  const allowed = groupableCodes(plan, unique)
  if (unique.some((code) => !allowed.has(code))) {
    throw new PlanError('Only planned options of one area and at most one existing group can be grouped')
  }
  const existing = unique.map((code) => groupOf(plan, code)).find((group) => group !== undefined)
  const members = [...new Set([...(existing?.codes ?? []), ...unique])]
  if (members.length < 2) throw new PlanError('A group needs at least two modules')
  const groups = existing
    ? (plan.moduleGroups ?? []).map((group) =>
        group.id === existing.id ? { ...group, codes: members } : group,
      )
    : [...(plan.moduleGroups ?? []), { id: newGroupId(plan), codes: members }]
  return { ...plan, moduleGroups: groups }
}

/** Takes a module out of its group; it stays planned where it is. */
export function leaveModuleGroup(plan: Plan, code: string): Plan {
  findModule(plan, code)
  if (!groupOf(plan, code)) throw new PlanError(`Module "${code}" is not in a group`)
  return detachFromGroup(plan, code)
}

/** Decides a group: `code` stays planned, the other members go back to the unplanned modules. */
export function keepFromModuleGroup(plan: Plan, code: string): Plan {
  const group = groupOf(plan, code)
  if (!group) throw new PlanError(`Module "${code}" is not in a group`)
  let next: Plan = plan
  for (const other of group.codes) {
    if (other !== code) next = moveModule(next, other, null)
  }
  return detachFromGroup(next, code)
}
