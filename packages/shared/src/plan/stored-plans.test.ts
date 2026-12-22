import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type PresetModule, presetSchema } from '../schema/preset.ts'
import { createGuestDocument, parseGuestDocument } from './document.ts'
import { addSemester, insertSemester } from './operations.ts'
import { createPlanFromPreset, MAX_SEMESTERS, type Plan, planSchema, resetPlan } from './plan.ts'
import { summarizePlan } from './summary.ts'
import { analyzeWhatIf } from './what-if.ts'

const example = presetSchema.parse(
  JSON.parse(readFileSync(new URL('../../examples/informatik-bsc-example.json', import.meta.url), 'utf8')),
)

const planFor = (preset = example): Plan =>
  createPlanFromPreset(preset, {
    id: 'plan',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })

/** Saves a plan and opens it again, like a reload in the browser. */
const reopen = (plan: Plan): Plan => {
  const parsed = parseGuestDocument(JSON.parse(JSON.stringify(createGuestDocument(plan))))
  if (!parsed.success) throw new Error(parsed.details)
  return parsed.document.plan
}

describe('plans that were saved before a limit was enforced', () => {
  it('stops adding semesters at the limit and still opens longer plans', () => {
    let plan = planFor()
    while (plan.semesters.length < MAX_SEMESTERS) plan = addSemester(plan)
    expect(addSemester(plan)).toBe(plan)
    expect(insertSemester(plan, 0)).toBe(plan)

    const longer = {
      ...plan,
      semesters: [...plan.semesters, { id: 'extra', kind: 'regular' as const, moduleCodes: [] }],
    }
    expect(reopen(longer).semesters).toHaveLength(MAX_SEMESTERS + 1)
  })

  it('cuts plan names that are too long', () => {
    const preset = structuredClone(example)
    preset.programme.name = '😀'.repeat(130)
    const plan = planFor(preset)
    expect([...plan.name]).toHaveLength(120)
    expect(reopen(plan).name).toBe(plan.name)
    expect(JSON.stringify(plan.name)).not.toContain('\\ud83d')

    expect(reopen({ ...plan, name: 'x'.repeat(200) }).name).toBe(`${'x'.repeat(119)}…`)
    expect(reopen({ ...plan, name: 'x'.repeat(120) }).name).toBe('x'.repeat(120))
  })

  it('drops empty catalog texts instead of rejecting the plan', () => {
    const plan = planFor()
    const [module] = plan.modules
    if (!module) throw new Error('expected a module')
    module.details = {
      remarks: '',
      content: 'Inhalt',
      literature: ['', 'Buch'],
      examForms: [''],
      additionalFields: [
        { label: 'Leer', value: '' },
        { label: 'Ort', value: 'A1' },
      ],
    }
    expect(reopen(plan).modules[0]?.details).toEqual({
      content: 'Inhalt',
      literature: ['Buch'],
      additionalFields: [{ label: 'Ort', value: 'A1' }],
    })
  })

  it('makes repeated area ids and codes unique', () => {
    const plan = planFor()
    const [area] = plan.areas
    const code = area?.moduleCodes[0]
    if (!area || !code) throw new Error('expected an area')
    const repeated = { ...area, name: 'Zweite', moduleCodes: [code, code] }
    const stored = { ...plan, areas: [...plan.areas, repeated, repeated] }
    const opened = reopen(stored)
    expect(new Set(opened.areas.map((item) => item.id)).size).toBe(stored.areas.length)
    expect(opened.areas[0]).toEqual(area)
    expect(opened.areas.at(-1)).toMatchObject({ name: 'Zweite', moduleCodes: [code] })
    expect(presetSchema.parse({ ...example, areas: stored.areas }).areas).toEqual(opened.areas)

    const choice = { id: 'wahl', name: 'Wahl', areaIds: [area.id, repeated.id] }
    expect(reopen({ ...plan, areaChoices: [choice, choice] }).areaChoices?.map((item) => item.id)).toEqual([
      'wahl',
      'wahl-2',
    ])
  })

  it('counts a grade the rules do not list instead of crashing the board', () => {
    const plan = planFor()
    const [module] = plan.modules
    if (!module) throw new Error('expected a module')
    module.attempts = [{ attemptNo: 1, result: 'passed', grade: 1.5 }]
    const opened = reopen(plan)
    expect(summarizePlan(opened).overall.value).toBe('1.5')
    expect(analyzeWhatIf(opened).current).toBe('1.5')
    expect(opened.rules.allowedValues).toEqual(plan.rules.allowedValues)
  })

  it('resets to a sane number of semesters', () => {
    const plan = planFor()
    plan.preset.standardSemesters = 1_000_000_000
    expect(resetPlan(reopen(plan)).semesters).toHaveLength(MAX_SEMESTERS)
  })

  it('reports an endlessly nested calculation as invalid instead of overflowing the stack', () => {
    const nested = (levels: number) => {
      let node: Record<string, unknown> = {
        id: 'leaf',
        weightMode: 'credits',
        children: [{ kind: 'module', code: 'INF-101' }],
      }
      for (let level = 1; level < levels; level++) {
        node = { id: `n${level}`, weightMode: 'credits', children: [{ kind: 'group', node }] }
      }
      return node
    }
    const withLevels = (levels: number) => {
      const document = createGuestDocument(planFor())
      return {
        ...document,
        plan: { ...document.plan, rules: { ...document.plan.rules, aggregation: nested(levels) } },
      }
    }
    expect(parseGuestDocument(withLevels(100))).toMatchObject({ success: true })
    expect(parseGuestDocument(withLevels(50_000))).toMatchObject({ success: false, reason: 'invalid' })
    const preset = { ...example, gradeRules: { ...example.gradeRules, aggregation: nested(50_000) } }
    expect(presetSchema.safeParse(preset).success).toBe(false)
  })

  it('still rejects misplaced placeholders and unknown picks', () => {
    const plan = planFor()
    const areaId = plan.areas[0]?.id ?? ''
    const id = 'placeholder-x'
    const withPlaceholder = (semesters: number, backlog: string[]) => ({
      ...plan,
      placeholders: [{ id, areaId }],
      semesters: plan.semesters.map((semester, index) =>
        index < semesters ? { ...semester, moduleCodes: [...semester.moduleCodes, id] } : semester,
      ),
      backlog: [...plan.backlog, ...backlog],
    })
    expect(planSchema.safeParse(withPlaceholder(1, [])).success).toBe(true)
    expect(planSchema.safeParse(withPlaceholder(2, [])).success).toBe(false)
    expect(planSchema.safeParse(withPlaceholder(0, [id])).success).toBe(false)
    expect(planSchema.safeParse({ ...plan, chosenAreas: { nope: areaId } }).success).toBe(false)
  })
})

describe('compulsory modules next to marked options', () => {
  it('stay planned when only the options are marked as elective', () => {
    const preset = structuredClone(example)
    const [compulsory, ...options] = preset.modules.slice(0, 4) as [PresetModule, ...PresetModule[]]
    for (const module of [compulsory, ...options]) module.typicalSemester = 1
    for (const module of options) module.elective = true
    preset.areas = [
      {
        id: 'gemischt',
        name: 'Gemischt',
        minCredits: compulsory.credits,
        maxCredits: compulsory.credits,
        moduleCodes: [compulsory, ...options].map((module) => module.code),
      },
    ]
    const plan = planFor(presetSchema.parse(preset))
    expect(plan.semesters[0]?.moduleCodes).toContain(compulsory.code)
    expect(plan.backlog).toEqual(expect.arrayContaining(options.map((module) => module.code)))
  })
})
