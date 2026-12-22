import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Preset, presetSchema } from '../schema/preset.ts'
import { setModuleAttempts } from './attempts.ts'
import { addCustomModule } from './custom-modules.ts'
import { fitImportRow, mergeImportAttempts, mergeImportResults, parseGradeImport } from './grade-import.ts'
import {
  findModule,
  moveModule,
  setExamDate,
  setModuleResult,
  setSelfStudy,
  setTargetGrade,
} from './operations.ts'
import { createPlanFromPreset, type Plan, planSchema } from './plan.ts'
import { applyPresetUpdate, diffPresetUpdate, hasPresetChanges } from './preset-update.ts'
import { setRecognition } from './recognition.ts'
import { forkPlan, toSharedPlan } from './share.ts'
import { summarizePlan } from './summary.ts'
import { analyzeWhatIf } from './what-if.ts'

const loadPreset = (path: string) =>
  presetSchema.parse(JSON.parse(readFileSync(new URL(`../../examples/${path}`, import.meta.url), 'utf8')))

const luh = loadPreset('luh-technische-informatik-bsc-2026.json')
const example = loadPreset('informatik-bsc-example.json')

const planFor = (preset: Preset): Plan =>
  createPlanFromPreset(preset, {
    id: 'plan',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })

describe('sharing', () => {
  const privatePlan = () => {
    let plan = setModuleResult(planFor(example), 'INF-101', { kind: 'graded', grade: 1.3 })
    plan = setExamDate(plan, 'INF-102', '2027-07-20')
    return setTargetGrade(moveModule(plan, 'BA-601', null), 1.7)
  }

  it('reveals the structure but no results, exam dates or target grade', () => {
    const shared = toSharedPlan(privatePlan())
    expect(shared.modules.every((module) => module.attempts.length === 0)).toBe(true)
    expect(shared.modules.some((module) => 'examDate' in module)).toBe(false)
    expect('targetGrade' in shared).toBe(false)
    expect(shared.backlog).toEqual(['BA-601'])
    expect(shared.id).toBe('shared')
    expect(planSchema.safeParse(shared).success).toBe(true)
    expect(JSON.stringify(shared)).not.toContain('2027-07-20')
  })

  it('leaves out modules that are only there because of a result', () => {
    let plan = setModuleResult(planFor(example), 'SQ-101', { kind: 'passed' })
    const next = structuredClone(example)
    next.modules = next.modules.filter((m) => m.code !== 'SQ-101')
    next.areas = next.areas.map((area) => ({
      ...area,
      moduleCodes: area.moduleCodes.filter((code) => code !== 'SQ-101'),
    }))
    next.areas = next.areas.filter((area) => area.moduleCodes.length > 0)
    plan = applyPresetUpdate(plan, next)
    expect(plan.modules.some((m) => m.retired)).toBe(true)
    const shared = toSharedPlan(plan)
    expect(planSchema.safeParse(shared).success).toBe(true)
    expect(JSON.stringify(shared)).not.toMatch(/SQ-101|retired/)

    // A module still listed in an area stays, without the mark.
    const listed = toSharedPlan({
      ...planFor(example),
      modules: planFor(example).modules.map((m) => ({ ...m, retired: true as const })),
    })
    expect(planSchema.safeParse(listed).success).toBe(true)
    expect(JSON.stringify(listed)).not.toContain('retired')
  })

  it('forks into an independent plan with its own identity', () => {
    const fork = forkPlan(toSharedPlan(privatePlan()), { id: 'mine', now: new Date('2026-10-01T08:00:00Z') })
    expect(fork).toMatchObject({
      id: 'mine',
      createdAt: '2026-10-01T08:00:00.000Z',
      updatedAt: '2026-10-01T08:00:00.000Z',
    })
    expect(fork.backlog).toEqual(['BA-601'])
    expect(planSchema.safeParse(fork).success).toBe(true)
  })
})

describe('parseGradeImport', () => {
  const notenspiegel = [
    'Prüfungsnummer\tModul\tNote\tStatus\tLP',
    '1001\tProgrammieren I\t\tBE\t5',
    '1002\tGrundlagen digitaler Systeme\t2,3\tBE\t5',
    '1003\tMathematik für die Ingenieurwissenschaften I\t5,0\tNB\t8',
    '1003\tMathematik für die Ingenieurwissenschaften I\t3,7\tBE\t8',
    '1004\tMathematik für die Ingenieurwissenschaften II\t1,7\tBE\t8,0',
    '1005\tRechnernetze 5,0 LP\t1.5\tBE',
    '1006\tUnbekanntes Modul\t2,0\tBE\t5',
    '',
    'Mathematik für die Ingenieurwissenschaften 2,0',
    'Datum 15.02.2027 Rechnerarchitektur',
  ].join('\n')

  const rows = () => parseGradeImport(notenspiegel, planFor(luh))
  const byLine = (line: number) => rows().find((row) => row.line === line)

  it('matches module names, including Roman numerals, and reads grades and pass markers', () => {
    expect(byLine(1)).toMatchObject({ status: 'no_result' })
    expect(byLine(2)).toMatchObject({ status: 'matched', moduleCode: 'GI-PROG1', result: { kind: 'passed' } })
    expect(byLine(3)).toMatchObject({
      status: 'matched',
      moduleCode: 'GI-GDS',
      result: { kind: 'graded', grade: 2.3 },
    })
    expect(byLine(4)).toMatchObject({
      status: 'matched',
      moduleCode: 'GM-MATHE1',
      result: { kind: 'graded', grade: 5 },
    })
    expect(byLine(6)).toMatchObject({
      status: 'matched',
      moduleCode: 'GM-MATHE2',
      result: { kind: 'graded', grade: 1.7 },
    })
  })

  it('skips credit values next to grades', () => {
    expect(byLine(7)).toMatchObject({
      status: 'matched',
      moduleCode: 'GI-RN',
      result: { kind: 'graded', grade: 1.5 },
    })
  })

  it('reports lines it cannot place', () => {
    expect(byLine(8)).toMatchObject({ status: 'unmatched', result: { kind: 'graded', grade: 2 } })
    const ambiguous = byLine(10)
    expect(ambiguous?.status).toBe('ambiguous')
    expect(ambiguous?.candidates).toEqual(expect.arrayContaining(['GM-MATHE1', 'GM-MATHE2']))
    expect(byLine(11)).toMatchObject({ status: 'no_result' })
    expect(byLine(9)).toBeUndefined()
  })

  it('flags results that do not fit the module or the grade scale', () => {
    const plan = planFor(example)
    const [notAllowed, passForGraded] = parseGradeImport(
      'Grundlagen der Programmierung 1,5\nAnalysis I bestanden',
      plan,
    )
    expect(notAllowed).toMatchObject({ status: 'invalid', moduleCode: 'INF-101' })
    expect(passForGraded).toMatchObject({ status: 'invalid', moduleCode: 'MAT-102' })
  })

  describe('numbers that are not the grade', () => {
    /** The first example module, 5 LP and named "Analysis 1", next to an "Analysis 2". */
    const plan = (() => {
      const preset = structuredClone(example)
      const [first, second] = preset.modules
      if (!first || !second) throw new Error('expected modules')
      Object.assign(first, { name: 'Analysis 1', credits: 5 })
      Object.assign(second, { name: 'Analysis 2', credits: 8 })
      return planFor(preset)
    })()
    const code = plan.modules[0]?.code ?? ''
    const read = (line: string) => parseGradeImport(line, plan)[0]

    it.each([
      ['Analysis 1\t5,0\t1,3\tBE', 1.3],
      ['Analysis 1\t1,3\t5,0', 1.3],
      ['Analysis 1\t5,0\t5,0\tNB', 5],
      ['Analysis 1\t5,0\tNB', 5],
      ['Analysis 1\tLP: 5,0\tNote 2,0', 2],
      ['Analysis 1 am 2.10.2027 1,0', 1],
    ])('reads the grade in %j', (line, grade) => {
      expect(read(line)).toMatchObject({
        status: 'matched',
        moduleCode: code,
        result: { kind: 'graded', grade },
      })
    })

    it.each(['Analysis 1\t5,0\tBE', 'Analysis 1\t5,0', 'Analysis 1\t3,0\t1,3', 'Analysis 1\t1,3\tNB'])(
      'leaves %j to the student',
      (line) => {
        const row = read(line)
        expect(row).toMatchObject({ status: 'invalid', moduleCode: code })
        expect(row?.result?.kind).not.toBe('graded')
      },
    )

    it('imports nothing for an exam that is only registered', () => {
      expect(read('Analysis 1\tAN\t5,0')).toMatchObject({ status: 'no_result', result: null })
    })

    it('does not take the digits of grades and dates for the number of a module', () => {
      expect(read('Analysis 2\t1,3')).toMatchObject({ status: 'matched', moduleCode: plan.modules[1]?.code })
      expect(read('Analysis\t2,0\t01.02.2027')).toMatchObject({ status: 'unmatched' })
    })
  })

  it('reads the line again for a module picked by hand, so the grade survives', () => {
    const plan = planFor(example)
    const [row] = parseGradeImport('SQ-101 1,7', plan)
    expect(row).toMatchObject({ status: 'matched', result: { kind: 'passed' } })
    if (row)
      expect(fitImportRow(row, findModule(plan, 'INF-101'), plan)).toEqual({ kind: 'graded', grade: 1.7 })
  })

  it('records a fail without a grade when the programme has no 5,0', () => {
    const plan = planFor(example)
    plan.rules.allowedValues = plan.rules.allowedValues.filter((grade) => grade !== 5)
    const [row] = parseGradeImport('INF-101 nicht bestanden', plan)
    expect(row).toMatchObject({ status: 'matched', result: { kind: 'failed' } })
    const attempts = mergeImportAttempts([{ moduleCode: 'INF-101', result: { kind: 'failed' } }], plan)
    expect(setModuleAttempts(plan, 'INF-101', attempts.get('INF-101') ?? []).modules[0]?.attempts).toEqual([
      { attemptNo: 1, result: 'failed' },
    ])
  })

  it('keeps the best of several attempts', () => {
    const plan = planFor(luh)
    const matched = rows().flatMap((row) =>
      row.status === 'matched' && row.moduleCode && row.result
        ? [{ moduleCode: row.moduleCode, result: row.result }]
        : [],
    )
    const merged = mergeImportResults(matched, plan)
    expect(merged.get('GM-MATHE1')).toEqual({ kind: 'graded', grade: 3.7 })
    expect(merged.get('GI-PROG1')).toEqual({ kind: 'passed' })
    expect(
      mergeImportResults(
        [
          { moduleCode: 'GI-GDS', result: { kind: 'graded', grade: 2.0 } },
          { moduleCode: 'GI-GDS', result: { kind: 'graded', grade: 1.3 } },
          { moduleCode: 'GI-GDS', result: { kind: 'graded', grade: 5.0 } },
        ],
        plan,
      ).get('GI-GDS'),
    ).toEqual({ kind: 'graded', grade: 1.3 })
  })
})

describe('preset updates', () => {
  const planWithHistory = () => {
    let plan = planFor(example)
    plan = setModuleResult(plan, 'INF-101', { kind: 'graded', grade: 1.3 })
    plan = setModuleResult(plan, 'INF-201', { kind: 'graded', grade: 2.0 })
    plan = setModuleResult(plan, 'SQ-101', { kind: 'passed' })
    plan = setExamDate(plan, 'INF-202', '2027-07-15')
    return moveModule(plan, 'INF-202', 's5')
  }

  const newerPreset = (): Preset => {
    const next = structuredClone(example)
    next.poVersion = 'PO 2027 (fiktiv)'
    const rename = next.modules.find((m) => m.code === 'INF-202')
    if (rename) rename.name = 'Theoretische Informatik I'
    const regrade = next.modules.find((m) => m.code === 'INF-201')
    if (regrade) {
      regrade.grading = 'pass_fail'
      regrade.countsTowardAverage = false
    }
    next.modules = next.modules.filter((m) => m.code !== 'WP-401' && m.code !== 'SQ-101')
    next.modules.push({
      code: 'WP-403',
      name: 'Maschinelles Lernen',
      credits: 6,
      grading: 'graded',
      countsTowardAverage: true,
      category: 'Wahlpflicht',
      offering: 'summer',
    })
    return next
  }

  it('finds nothing to do when the preset is unchanged', () => {
    expect(hasPresetChanges(diffPresetUpdate(planWithHistory(), example))).toBe(false)
  })

  it('describes added, removed and changed modules, and results that no longer fit', () => {
    const diff = diffPresetUpdate(planWithHistory(), newerPreset())
    expect(diff.added.map((m) => m.code)).toEqual(['WP-403'])
    expect(diff.removed).toEqual([
      { code: 'SQ-101', name: 'Schlüsselqualifikation: Wissenschaftliches Arbeiten', kept: true },
      { code: 'WP-401', name: 'Datenbanksysteme', kept: false },
    ])
    expect(diff.changed).toEqual([
      {
        code: 'INF-201',
        name: 'Rechnerarchitektur',
        fields: ['grading', 'countsTowardAverage'],
        resultCleared: true,
      },
      { code: 'INF-202', name: 'Theoretische Informatik I', fields: ['name'], resultCleared: false },
    ])
    expect(diff.info).toEqual(['poVersion'])
    expect(hasPresetChanges(diff)).toBe(true)
  })

  it('applies the update while keeping placements, results and exam dates that still fit', () => {
    const plan = applyPresetUpdate(planWithHistory(), newerPreset())
    expect(planSchema.safeParse(plan).success).toBe(true)
    const module = (code: string) => plan.modules.find((m) => m.code === code)

    expect(module('INF-101')?.attempts).toEqual([{ attemptNo: 1, result: 'passed', grade: 1.3 }])
    expect(module('INF-202')).toMatchObject({ name: 'Theoretische Informatik I', examDate: '2027-07-15' })
    expect(plan.semesters[4]?.moduleCodes).toContain('INF-202')
    expect(module('INF-201')).toMatchObject({ grading: 'pass_fail', attempts: [] })
    expect(module('WP-401')).toBeUndefined()
    expect(plan.semesters.flatMap((s) => s.moduleCodes)).not.toContain('WP-401')
    expect(module('SQ-101')?.attempts).toHaveLength(1)
    expect(module('SQ-101')?.retired).toBe(true)
    expect(plan.backlog).toContain('WP-403')
    expect(plan.preset.poVersion).toBe('PO 2027 (fiktiv)')
    expect(hasPresetChanges(diffPresetUpdate(plan, newerPreset()))).toBe(false)
  })

  it('keeps modules the student only learns out of the average', () => {
    const plan = setSelfStudy(planWithHistory(), 'INF-201', true)
    const updated = applyPresetUpdate(plan, { ...example, poVersion: 'PO 2028' })
    expect(updated.modules.find((m) => m.code === 'INF-201')?.selfStudy).toBe(true)
    expect(summarizePlan(updated)).toEqual(summarizePlan(plan))
  })

  it('reports a change of only the internship or the alternative group', () => {
    const next = structuredClone(example)
    const [first, second] = next.modules
    if (first) first.internship = true
    if (second) second.alternativeGroup = 'gruppe'
    const diff = diffPresetUpdate(planFor(example), next)
    expect(diff.changed).toMatchObject([
      { fields: [], otherFields: ['internship'], resultCleared: false },
      { fields: [], otherFields: ['alternativeGroup'], resultCleared: false },
    ])
    expect(hasPresetChanges(diff)).toBe(true)
  })

  it('keeps removed modules with a recognition or an exam date', () => {
    let plan = setExamDate(planFor(example), 'WP-401', '2027-07-15')
    plan = setRecognition(plan, 'SQ-101', { status: 'requested' })
    expect(diffPresetUpdate(plan, newerPreset()).removed).toMatchObject([
      { code: 'SQ-101', kept: true },
      { code: 'WP-401', kept: true },
    ])
    const updated = applyPresetUpdate(plan, newerPreset())
    expect(planSchema.safeParse(updated).success).toBe(true)
    expect(updated.modules.find((m) => m.code === 'WP-401')).toMatchObject({
      examDate: '2027-07-15',
      retired: true,
    })
    expect(updated.modules.find((m) => m.code === 'SQ-101')?.recognition).toEqual({ status: 'requested' })
  })

  it('judges stored results by the new pass threshold', () => {
    const next = structuredClone(example)
    next.gradeRules.passThreshold = 1.7
    const result = (code: string) =>
      applyPresetUpdate(planWithHistory(), next).modules.find((m) => m.code === code)?.attempts[0]?.result
    expect(result('INF-101')).toBe('passed')
    expect(result('INF-201')).toBe('failed')
    expect(result('SQ-101')).toBe('passed')
  })

  it('keeps grades of removed and custom modules that the new scale does not know, and still computes', () => {
    const added = addCustomModule(planFor(example), {
      name: 'Tutorium',
      credits: 4,
      grading: 'graded',
      countsTowardAverage: true,
      offering: 'both',
      areaId: null,
    })
    let plan = setModuleResult(added.plan, added.code, { kind: 'graded', grade: 1.3 })
    plan = setModuleResult(plan, 'WP-401', { kind: 'graded', grade: 1.3 })
    const next = newerPreset()
    next.gradeRules.allowedValues = next.gradeRules.allowedValues.filter((grade) => grade !== 1.3)
    const updated = applyPresetUpdate(plan, next)
    expect(updated.modules.find((m) => m.code === 'WP-401')?.attempts).toHaveLength(1)
    expect(summarizePlan(updated).overall.value).toBe('1.3')
    expect(analyzeWhatIf(updated).current).toBe('1.3')
  })

  it('clears grades and a target grade that the new grade scale no longer allows', () => {
    const next = structuredClone(example)
    next.gradeRules.allowedValues = next.gradeRules.allowedValues.filter(
      (grade) => grade !== 1.3 && grade !== 1.7,
    )
    const plan = setTargetGrade(planWithHistory(), 1.7)
    const diff = diffPresetUpdate(plan, next)
    expect(diff.rulesChanged).toBe(true)
    expect(diff.targetGradeCleared).toBe(true)
    expect(diff.changed).toContainEqual({
      code: 'INF-101',
      name: 'Grundlagen der Programmierung',
      fields: [],
      resultCleared: true,
    })

    const updated = applyPresetUpdate(plan, next)
    expect(updated.modules.find((m) => m.code === 'INF-101')?.attempts).toEqual([])
    expect(updated.targetGrade).toBeUndefined()
    expect(planSchema.safeParse(updated).success).toBe(true)
  })
})
