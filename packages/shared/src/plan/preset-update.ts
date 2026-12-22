import { gradeToTenths } from '../engine/units.ts'
import type { Preset, PresetModule } from '../schema/preset.ts'
import { detachFromGroup, type Plan, type PlanModule, type PresetInfo, presetInfoFrom } from './plan.ts'

export type ModuleField =
  | 'name'
  | 'credits'
  | 'grading'
  | 'countsTowardAverage'
  | 'category'
  | 'offering'
  | 'typicalSemester'
  | 'prerequisites'
  | 'requiresCredits'
  | 'maxAttempts'
  | 'details'
  | 'elective'

/** Fields compared too, but kept apart from `ModuleField`, whose names the web app has texts for. */
export type OtherModuleField = 'internship' | 'alternativeGroup'

const OTHER_FIELDS: OtherModuleField[] = ['internship', 'alternativeGroup']

const MODULE_FIELDS: ModuleField[] = [
  'name',
  'credits',
  'grading',
  'countsTowardAverage',
  'category',
  'offering',
  'typicalSemester',
  'prerequisites',
  'requiresCredits',
  'maxAttempts',
  'details',
  'elective',
]

export interface ModuleChange {
  code: string
  name: string
  fields: ModuleField[]
  /** Set when any of these changed. */
  otherFields?: OtherModuleField[]
  /** The module's results no longer fit (grading changed or grade no longer allowed) and will be removed. */
  resultCleared: boolean
}

export interface RemovedModule {
  code: string
  name: string
  /** Modules with a result, a recognition or an exam date stay in the plan as history; the others are removed. */
  kept: boolean
}

export interface PresetDiff {
  added: PresetModule[]
  removed: RemovedModule[]
  changed: ModuleChange[]
  info: (keyof PresetInfo)[]
  rulesChanged: boolean
  areasChanged: boolean
  targetGradeCleared: boolean
}

/** JSON with sorted keys and without undefined values, so equal data compares equal. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b)

const hasResult = (module: PlanModule): boolean => module.attempts.length > 0

/** The student entered something that would be lost with the module. */
const hasRecords = (module: PlanModule): boolean =>
  hasResult(module) || module.recognition !== undefined || module.examDate !== undefined

/** Attempts judged by a new pass threshold: `result` has to match the grade, also where the grade can't be read. */
const judgedBy = (attempts: PlanModule['attempts'], passThreshold: number): PlanModule['attempts'] =>
  attempts.map((attempt) =>
    attempt.grade === undefined || (attempt.result !== 'passed' && attempt.result !== 'failed')
      ? attempt
      : { ...attempt, result: attempt.grade <= passThreshold ? 'passed' : 'failed' },
  )

function resultStillFits(module: PlanModule, next: PresetModule, allowed: ReadonlySet<number>): boolean {
  if (!hasResult(module)) return true
  if (module.grading !== next.grading) return false
  return module.attempts.every(
    (attempt) => attempt.grade === undefined || allowed.has(gradeToTenths(attempt.grade)),
  )
}

export function diffPresetUpdate(plan: Plan, preset: Preset): PresetDiff {
  const current = new Map(plan.modules.map((module) => [module.code, module]))
  const incoming = new Set(preset.modules.map((module) => module.code))
  const allowed = new Set(preset.gradeRules.allowedValues.map(gradeToTenths))

  const added = preset.modules.filter((module) => !current.has(module.code))
  const removed = plan.modules
    .filter((module) => !incoming.has(module.code) && !module.retired && !module.custom)
    .map((module) => ({ code: module.code, name: module.name, kept: hasRecords(module) }))

  const changed: ModuleChange[] = []
  for (const next of preset.modules) {
    const module = current.get(next.code)
    if (!module) continue
    const fields = MODULE_FIELDS.filter((field) => !same(module[field], next[field]))
    const otherFields = OTHER_FIELDS.filter((field) => !same(module[field], next[field]))
    const resultCleared = !resultStillFits(module, next, allowed)
    if (fields.length > 0 || otherFields.length > 0 || resultCleared)
      changed.push({
        code: next.code,
        name: next.name,
        fields,
        ...(otherFields.length > 0 ? { otherFields } : {}),
        resultCleared,
      })
  }

  const info = presetInfoFrom(preset)
  const infoKeys = Object.keys(info) as (keyof PresetInfo)[]
  const infoChanged = infoKeys.filter((key) => !same(plan.preset[key], info[key]))

  return {
    added,
    removed,
    changed,
    info: infoChanged,
    rulesChanged: !same(plan.rules, preset.gradeRules),
    areasChanged:
      !same(withoutCustomCodes(plan), preset.areas) ||
      !same(plan.areaChoices ?? [], preset.areaChoices ?? []),
    targetGradeCleared:
      plan.targetGrade !== undefined && !preset.gradeRules.allowedValues.includes(plan.targetGrade),
  }
}

/** The plan's areas without the codes of custom modules, which the programme data never contains. */
function withoutCustomCodes(plan: Plan): Plan['areas'] {
  const custom = new Set(plan.modules.filter((module) => module.custom).map((module) => module.code))
  return plan.areas.map((area) => ({
    ...area,
    moduleCodes: area.moduleCodes.filter((code) => !custom.has(code)),
  }))
}

export const hasPresetChanges = (diff: PresetDiff): boolean =>
  diff.added.length > 0 ||
  diff.removed.length > 0 ||
  diff.changed.length > 0 ||
  diff.info.length > 0 ||
  diff.rulesChanged ||
  diff.areasChanged

/**
 * Moves a plan to a newer version of its preset. Placements, results and exam dates are kept wherever they
 * still fit. New modules go to the backlog, untouched removed modules disappear, removed modules with something the
 * student entered stay as history, and results that no longer fit are cleared. Custom and removed modules keep
 * grades the new scale doesn't allow, because no new version of the module replaces them (see `planGradeRules`).
 */
export function applyPresetUpdate(plan: Plan, preset: Preset): Plan {
  const current = new Map(plan.modules.map((module) => [module.code, module]))
  const allowed = new Set(preset.gradeRules.allowedValues.map(gradeToTenths))
  const { passThreshold } = preset.gradeRules

  const updated: PlanModule[] = preset.modules.map((next) => {
    const module = current.get(next.code)
    const snapshot = structuredClone(next)
    if (!module) return { ...snapshot, attempts: [] }
    const kept = resultStillFits(module, next, allowed)
    return {
      ...snapshot,
      attempts: kept ? judgedBy(module.attempts, passThreshold) : [],
      ...(module.examDate ? { examDate: module.examDate } : {}),
      ...(module.recognition ? { recognition: module.recognition } : {}),
      ...(module.selfStudy ? { selfStudy: true as const } : {}),
    }
  })
  const incoming = new Set(preset.modules.map((module) => module.code))
  const custom = plan.modules
    .filter((module) => module.custom && !incoming.has(module.code))
    .map((module) => ({ ...module, attempts: judgedBy(module.attempts, passThreshold) }))
  const history = plan.modules
    .filter((module) => !incoming.has(module.code) && !module.custom && hasRecords(module))
    .map((module) => ({
      ...module,
      attempts: judgedBy(module.attempts, passThreshold),
      retired: true as const,
    }))
  const modules = [...updated, ...history, ...custom]
  const remaining = new Set(modules.map((module) => module.code))

  const placed = new Set(plan.semesters.flatMap((semester) => semester.moduleCodes))
  const backlog = [
    ...plan.backlog.filter((code) => remaining.has(code)),
    ...preset.modules.filter((module) => !current.has(module.code)).map((module) => module.code),
  ]
  // Kept history modules that were never placed stay reachable in the backlog.
  for (const module of history) {
    if (!placed.has(module.code) && !backlog.includes(module.code)) backlog.push(module.code)
  }

  const newAreaIds = new Set(preset.areas.map((area) => area.id))
  const placeholders = (plan.placeholders ?? []).filter((placeholder) => newAreaIds.has(placeholder.areaId))
  const keptPlaceholders = new Set(placeholders.map((placeholder) => placeholder.id))
  const droppedPlaceholders = new Set(
    (plan.placeholders ?? []).map((placeholder) => placeholder.id).filter((id) => !keptPlaceholders.has(id)),
  )
  const areas = structuredClone(preset.areas).map((area) => ({
    ...area,
    moduleCodes: [
      ...area.moduleCodes,
      ...custom
        .filter((module) =>
          plan.areas.some((old) => old.id === area.id && old.moduleCodes.includes(module.code)),
        )
        .map((module) => module.code),
    ],
  }))
  // Groups keep only the modules the update keeps.
  const regrouped = plan.modules
    .filter((module) => !remaining.has(module.code))
    .reduce<Pick<Plan, 'moduleGroups'>>((groups, module) => detachFromGroup(groups, module.code), {
      moduleGroups: plan.moduleGroups,
    })
  const {
    targetGrade,
    placeholders: _placeholders,
    areaChoices: _areaChoices,
    chosenAreas: previousPicks,
    moduleGroups: _moduleGroups,
    ...rest
  } = plan
  const keepTarget = targetGrade !== undefined && preset.gradeRules.allowedValues.includes(targetGrade)
  // A pick such as the Nebenfach stays while its choice still offers that area.
  const chosenAreas = Object.fromEntries(
    Object.entries(previousPicks ?? {}).filter(([choiceId, areaId]) =>
      preset.areaChoices?.some((choice) => choice.id === choiceId && choice.areaIds.includes(areaId)),
    ),
  )

  return {
    ...rest,
    ...(keepTarget ? { targetGrade } : {}),
    preset: presetInfoFrom(preset),
    rules: structuredClone(preset.gradeRules),
    areas,
    ...(preset.areaChoices ? { areaChoices: structuredClone(preset.areaChoices) } : {}),
    ...(Object.keys(chosenAreas).length > 0 ? { chosenAreas } : {}),
    ...(regrouped.moduleGroups ? { moduleGroups: regrouped.moduleGroups } : {}),
    ...(placeholders.length > 0 ? { placeholders } : {}),
    semesters: plan.semesters.map((semester) => ({
      ...semester,
      moduleCodes: semester.moduleCodes.filter(
        (code) => remaining.has(code) || (keptPlaceholders.has(code) && !droppedPlaceholders.has(code)),
      ),
    })),
    backlog,
    modules,
  }
}
