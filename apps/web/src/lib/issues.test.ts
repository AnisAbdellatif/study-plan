import { createPlanFromPreset, presetSchema, setSemesterKind, validatePlan } from '@study-plan/shared'
import { expect, it } from 'vitest'
import example from '../../../../packages/shared/examples/informatik-bsc-example.json'
import i18n from '../i18n/index.ts'
import { describeIssues } from './issues.ts'

it('speaks of one or several modules in a leave semester', async () => {
  const created = createPlanFromPreset(presetSchema.parse(example), {
    id: 'p',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })
  const [first] = created.semesters
  if (!first) throw new Error('expected a semester')
  const leaveNote = (codes: string[]) => {
    const plan = setSemesterKind(
      { ...created, semesters: [{ ...first, moduleCodes: codes }, ...created.semesters.slice(1)] },
      first.id,
      'leave',
    )
    const issues = validatePlan(plan).filter((issue) => issue.kind === 'leave_semester_modules')
    return JSON.stringify(describeIssues(plan, issues))
  }
  const codes = first.moduleCodes.slice(0, 2)
  expect(leaveNote(codes.slice(0, 1))).toMatch(/trotzdem ist dort .* eingeplant/)
  expect(leaveNote(codes)).toMatch(/trotzdem sind dort .* eingeplant/)
  await i18n.changeLanguage('en')
  expect(leaveNote(codes.slice(0, 1))).toMatch(/ is planned in it/)
  expect(leaveNote(codes)).toMatch(/ are planned in it/)
})
