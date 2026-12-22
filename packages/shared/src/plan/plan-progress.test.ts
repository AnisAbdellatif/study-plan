import { describe, expect, it } from 'vitest'
import { flatRules } from '../engine/test-support.ts'
import { presetSchema } from '../schema/preset.ts'
import type { GradeRules } from '../schema/rules.ts'
import { creditRequirements } from './eligibility.ts'
import { graduationForecast } from './forecast.ts'
import { groupableCodes, groupModuleCodes } from './module-groups.ts'
import { moveModule, setModuleResult, setSelfStudy } from './operations.ts'
import { addPlaceholder, choiceAreas, chooseArea, unchooseModule } from './placeholders.ts'
import { createPlanFromPreset, type Plan } from './plan.ts'
import { setRecognition } from './recognition.ts'
import { suggestPlan } from './suggest.ts'
import { summarizePlan } from './summary.ts'
import { validatePlan } from './validation.ts'
import { analyzeWhatIf, passingGrades } from './what-if.ts'

type Fields = Record<string, unknown>

const graded = (code: string, credits: number, extra: Fields = {}) => ({
  code,
  name: code,
  credits,
  grading: 'graded',
  countsTowardAverage: true,
  category: 'Test',
  offering: 'both',
  ...extra,
})

const planOf = (modules: ReturnType<typeof graded>[], extra: Fields = {}, rules: Partial<GradeRules> = {}) =>
  createPlanFromPreset(
    presetSchema.parse({
      schemaVersion: 1,
      id: 'custom/test',
      university: { slug: 'uni', name: 'Uni' },
      programme: { slug: 'inf', name: 'Informatik', degree: 'bsc' },
      poVersion: 'PO',
      handbookVersion: 'MK',
      standardSemesters: 6,
      totalCredits: 180,
      creditLabel: 'LP',
      codesAreOfficial: false,
      gradeRules: { ...flatRules(modules.map((module) => module.code)), ...rules },
      modules,
      areas: [],
      ...extra,
    }),
    { id: 'p', startTerm: { season: 'winter', year: 2026 }, now: new Date('2026-09-13T10:00:00Z') },
  )

const pass = (plan: Plan, code: string, grade = 2.0) => setModuleResult(plan, code, { kind: 'graded', grade })

describe('semesters that are over', () => {
  const area = { id: 'wahl', name: 'Wahl', minCredits: 10, maxCredits: 10, moduleCodes: ['W1', 'W2'] }
  const plan = () =>
    addPlaceholder(
      planOf(
        [
          graded('A', 10, { typicalSemester: 1 }),
          graded('B', 10, { typicalSemester: 1 }),
          graded('BA', 10, { typicalSemester: 4, requiresCredits: 30 }),
          graded('W1', 10, { elective: true }),
          graded('W2', 10, { elective: true }),
        ],
        { areas: [area] },
      ),
      'wahl',
      's2',
    )

  it('bring no future credits for modules left open and placeholders not decided', () => {
    const passed = pass(plan(), 'A')
    const [ahead] = creditRequirements(passed)
    expect(ahead?.eligibleFromIndex).toBe(2)
    expect(creditRequirements(passed, { currentSemesterIndex: 1 })[0]?.eligibleFromIndex).toBeNull()

    const missing = (currentSemesterIndex?: number) =>
      validatePlan(passed, { currentSemesterIndex }).find((issue) => issue.kind === 'not_enough_credits')
    expect(missing()).toBeUndefined()
    expect(missing(1)).toMatchObject({ code: 'BA', available: 20 })
    expect(missing(2)).toMatchObject({ code: 'BA', available: 10 })

    const forecast = (currentSemesterIndex?: number) => graduationForecast(passed, { currentSemesterIndex })
    expect(forecast()).toMatchObject({ plannedCredits: 30, missingCredits: 140 })
    expect(forecast(2)).toMatchObject({ plannedCredits: 10, missingCredits: 160 })
  })

  it('leave a group to the options that can still be taken', () => {
    let grouped = moveModule(moveModule(plan(), 'W1', 's1'), 'W2', 's3')
    grouped = groupModuleCodes(grouped, ['W1', 'W2'])
    expect(graduationForecast(grouped, { currentSemesterIndex: 1 }).plannedCredits).toBe(10 + 10 + 10)
  })
})

describe('pace', () => {
  const modules = [
    graded('OLD', 60, { typicalSemester: 1 }),
    graded('NOW', 30, { typicalSemester: 3 }),
    graded('REST', 90, { typicalSemester: 4 }),
  ]

  it('counts neither recognised credits nor those of the running semester', () => {
    const base = pass(planOf(modules), 'OLD')
    expect(graduationForecast(base, { currentSemesterIndex: 2 }).atPace).toMatchObject({
      creditsPerSemester: 30,
      index: 5,
    })
    // The running semester brings its 30 credits once, whether they are entered already or not.
    expect(graduationForecast(pass(base, 'NOW'), { currentSemesterIndex: 2 }).atPace).toMatchObject({
      creditsPerSemester: 30,
      index: 5,
    })
    const recognised = setRecognition(base, 'OLD', { status: 'approved' })
    expect(graduationForecast(recognised, { currentSemesterIndex: 2 }).atPace).toBeNull()
  })

  it('adds no semester when the credits come out exactly', () => {
    // 60 credits in 7 semesters: the other 120 take exactly 14 more.
    const base = pass(planOf(modules), 'OLD')
    expect(graduationForecast(base, { currentSemesterIndex: 7 }).atPace?.index).toBe(20)
  })

  it('names no finish when the pace is too slow for one', () => {
    const slow = pass(planOf([graded('A', 2, { typicalSemester: 1 })]), 'A')
    expect(graduationForecast(slow, { currentSemesterIndex: 2 }).atPace).toBeNull()
  })
})

describe('passed modules among the unplanned ones', () => {
  it('count as planned and as chosen', () => {
    const area = { id: 'wahl', name: 'Wahl', minCredits: 5, maxCredits: 5, moduleCodes: ['W1', 'W2'] }
    const base = planOf([graded('W1', 5, { elective: true }), graded('W2', 5, { elective: true })], {
      areas: [area],
    })
    const plan = pass(base, 'W1')
    expect(plan.backlog).toContain('W1')
    expect(summarizePlan(plan)).toMatchObject({
      credits: { earned: 5, planned: 5 },
      areas: [{ earnedCredits: 5, plannedCredits: 5 }],
    })
    const [choice] = choiceAreas(plan)
    expect(choice?.chosenCredits).toBe(5)
    expect(choice?.available.map((module) => module.code)).toEqual(['W2'])
  })
})

describe('modules in several areas', () => {
  const plan = () =>
    planOf(
      ['MATHE', 'A1', 'B1'].map((code) => graded(code, 5)),
      {
        areas: [
          { id: 'nf-a', name: 'A', minCredits: 10, moduleCodes: ['MATHE', 'A1'] },
          { id: 'nf-b', name: 'B', minCredits: 10, moduleCodes: ['MATHE', 'B1'] },
        ],
        areaChoices: [{ id: 'nf', name: 'Nebenfach', areaIds: ['nf-a', 'nf-b'] }],
      },
    )
  const conflict = (value: Plan) =>
    validatePlan(value).find((issue) => issue.kind === 'area_choice_conflict') ?? null

  it('are no conflict and no reason to show the area that was not picked', () => {
    const picked = moveModule(chooseArea(plan(), 'nf', 'nf-b'), 'MATHE', 's1')
    expect(conflict(picked)).toBeNull()
    expect(summarizePlan(picked).areas.map((area) => area.id)).toEqual(['nf-b'])
    expect(conflict(moveModule(picked, 'A1', 's1'))).toMatchObject({ areaIds: ['nf-a'] })

    // Without a pick, a shared module and one of area A still fit area A alone.
    const open = moveModule(moveModule(plan(), 'MATHE', 's1'), 'A1', 's1')
    expect(conflict(open)).toBeNull()
    expect(conflict(moveModule(open, 'B1', 's1'))).toMatchObject({ areaIds: ['nf-a', 'nf-b'] })
  })

  it('can be grouped in every area they belong to, whatever is selected first', () => {
    let all = plan()
    for (const code of ['MATHE', 'A1', 'B1']) all = moveModule(all, code, 's1')
    expect([...groupableCodes(all, ['MATHE'])].sort()).toEqual(['A1', 'B1', 'MATHE'])
    expect([...groupableCodes(all, ['MATHE', 'B1'])].sort()).toEqual(['B1', 'MATHE'])
    expect(() => groupModuleCodes(all, ['MATHE', 'A1', 'B1'])).toThrow('one area')
    // An existing group keeps to one area too.
    expect(() => groupModuleCodes(groupModuleCodes(all, ['MATHE', 'A1']), ['MATHE', 'B1'])).toThrow(
      'one area',
    )
  })

  it('turn back into a placeholder of the area that applies', () => {
    const shared = planOf(
      ['MATHE', 'A1', 'B1'].map((code) => graded(code, 5, { elective: true })),
      {
        areas: [
          { id: 'nf-a', name: 'A', minCredits: 5, moduleCodes: ['MATHE', 'A1'] },
          { id: 'nf-b', name: 'B', minCredits: 5, moduleCodes: ['MATHE', 'B1'] },
        ],
        areaChoices: [{ id: 'nf', name: 'Nebenfach', areaIds: ['nf-a', 'nf-b'] }],
      },
    )
    const picked = moveModule(chooseArea(shared, 'nf', 'nf-b'), 'MATHE', 's1')
    expect(unchooseModule(picked, 'MATHE').placeholders).toMatchObject([{ areaId: 'nf-b' }])
  })
})

describe('what-if and suggestion', () => {
  const area = { id: 'wahl', name: 'Wahl', minCredits: 10, maxCredits: 10, moduleCodes: ['W1', 'W2'] }
  const grouped = () => {
    let plan = planOf(
      [
        graded('A', 10, { typicalSemester: 1 }),
        graded('W1', 10, { elective: true }),
        graded('W2', 6, { elective: true }),
      ],
      { areas: [area] },
    )
    plan = pass(plan, 'A', 3.0)
    return groupModuleCodes(moveModule(moveModule(plan, 'W1', 's2'), 'W2', 's2'), ['W1', 'W2'])
  }

  it('count a group once and leave self-study modules out', () => {
    expect(analyzeWhatIf(grouped())).toMatchObject({ openCodes: ['W1'], openCredits: 10, worstCase: '3.5' })
    const learning = setSelfStudy(grouped(), 'A', true)
    expect(analyzeWhatIf(learning)).toMatchObject({ current: null, bestCase: '1.0' })
    expect(analyzeWhatIf(setSelfStudy(moveModule(learning, 'W1', null), 'W2', true)).openCodes).toEqual([])
  })

  it('fall back to every passing grade when the usual steps hold none', () => {
    const plan = grouped()
    for (const standardGrades of [[], [5.0]]) {
      const rules = { ...plan.rules, standardGrades }
      expect(passingGrades(rules)).toEqual(plan.rules.allowedValues.filter((grade) => grade <= 4))
      expect(analyzeWhatIf({ ...plan, rules }, 2.0).target).toMatchObject({ reachable: true })
    }
  })

  it('try every grade when dropped grades make a worse one better', () => {
    // Y 10 LP 1.0; a group that drops up to 10 LP holds X 6 LP 3.7 and C 10 LP open. C at 4.0 is dropped itself.
    let plan = planOf(
      [graded('Y', 10), graded('X', 6), graded('C', 10, { typicalSemester: 1 })],
      {},
      {
        aggregation: {
          id: 'root',
          weightMode: 'credits',
          children: [
            { kind: 'module', code: 'Y' },
            {
              kind: 'group',
              node: {
                id: 'group',
                weightMode: 'credits',
                dropWorst: { maxCredits: 10 },
                children: [
                  { kind: 'module', code: 'X' },
                  { kind: 'module', code: 'C' },
                ],
              },
            },
          ],
        },
      },
    )
    plan = pass(pass(plan, 'Y', 1.0), 'X', 3.7)
    const analysis = analyzeWhatIf(plan, 2.0)
    expect(analysis.target).toEqual({ grade: 2.0, reachable: true, requiredGrade: 3.0 })
    expect(Number(analysis.worstCase)).toBeGreaterThan(2.0)
  })

  it('suggest with credits that count and free modules without a place from their group', () => {
    // Self-study credits don't open the thesis: only REAL does, so BA follows it.
    let plan = planOf([
      graded('LEARN', 30, { typicalSemester: 1 }),
      graded('REAL', 30, { typicalSemester: 2 }),
      graded('BA', 10, { typicalSemester: 2, requiresCredits: 30 }),
    ])
    plan = setSelfStudy(pass(plan, 'LEARN'), 'LEARN', true)
    const suggested = suggestPlan(plan, { fromSemesterIndex: 1 }).plan
    const indexOf = (code: string) => suggested.semesters.findIndex((s) => s.moduleCodes.includes(code))
    expect(indexOf('BA')).toBeGreaterThan(indexOf('REAL'))

    const gated = grouped()
    const impossible = {
      ...gated,
      modules: gated.modules.map((module) =>
        module.code === 'W1' ? { ...module, requiresCredits: 170 } : module,
      ),
    }
    const result = suggestPlan(impossible, { fromSemesterIndex: 1 })
    expect(result.unplaced).toEqual(['W1'])
    expect(result.plan.moduleGroups).toBeUndefined()
  })
})
