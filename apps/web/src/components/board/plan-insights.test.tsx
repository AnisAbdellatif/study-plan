import {
  analyzeWhatIf,
  type CreditRequirement,
  createPlanFromPreset,
  graduationForecast,
  type Plan,
} from '@study-plan/shared'
import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { luhPreset } from '../../test/fixtures.ts'
import { PlanInsights, type PlanInsightsProps } from './plan-insights.tsx'

const makePlan = (): Plan =>
  createPlanFromPreset(luhPreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })

function insights(plan: Plan, props: Partial<PlanInsightsProps> = {}) {
  return (
    <PlanInsights
      plan={plan}
      hints={[]}
      forecast={graduationForecast(plan)}
      whatIf={analyzeWhatIf(plan, plan.targetGrade)}
      requirements={[]}
      today="2026-10-01"
      upcoming={[]}
      canExportCalendar={false}
      onTargetChange={() => {}}
      onExportCalendar={() => {}}
      {...props}
    />
  )
}

const requirement = (values: Partial<CreditRequirement>): CreditRequirement => ({
  code: 'BA-BA',
  name: 'Bachelorarbeit',
  requiredCredits: 120,
  earnedCredits: 0,
  passed: false,
  eligibleNow: false,
  plannedIndex: null,
  eligibleFromIndex: null,
  openPrerequisites: [],
  ...values,
})

afterEach(() => vi.restoreAllMocks())

describe('target grade', () => {
  it('announces what the new target needs', () => {
    const plan = makePlan()
    const { rerender } = render(insights(plan))
    const result = within(screen.getByRole('region', { name: 'Was wäre, wenn' })).getByRole('status')
    expect(result).toHaveTextContent('Wähle einen Zielschnitt')
    rerender(insights({ ...plan, targetGrade: 2 }))
    // The same element, or the live region stays silent.
    expect(result).toHaveTextContent('Für 2,0 brauchst du')
  })

  it('shows a stored target that is not one of the usual steps', () => {
    render(insights({ ...makePlan(), targetGrade: 1.5 }))
    const select = screen.getByRole('combobox', { name: 'Zielschnitt' })
    expect(select).toHaveDisplayValue('1,5')
    const labels = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(labels.slice(0, 5)).toEqual(['–', '1,0', '1,3', '1,5', '1,7'])
  })
})

describe('credit requirement', () => {
  it('keeps the progress bar within its range', () => {
    render(insights(makePlan(), { requirements: [requirement({ earnedCredits: 130, eligibleNow: true })] }))
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '120')
    expect(screen.getByText('130 von 120 LP')).toBeInTheDocument()
  })

  it('is complete when no credits are required', () => {
    render(insights(makePlan(), { requirements: [requirement({ requiredCredits: 0, eligibleNow: true })] }))
    expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '100%' })
  })
})

describe('lists that scroll', () => {
  it('can be focused, so the keyboard can scroll them', () => {
    render(
      insights(makePlan(), {
        hints: [{ severity: 'warning', text: 'Ein Hinweis' }],
        upcoming: [{ kind: 'exam', code: 'GI-GDS', moduleName: 'Digitale Systeme', date: '2026-11-01' }],
      }),
    )
    for (const name of ['Hinweise zum Plan', 'Nächste Termine']) {
      expect(screen.getByRole('list', { name })).toHaveAttribute('tabindex', '0')
    }
  })

  it('shows two hints with the same text', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const hint = { severity: 'warning' as const, text: 'Seminar: gleicher Name' }
    render(insights(makePlan(), { hints: [hint, { ...hint }] }))
    expect(screen.getAllByText(hint.text)).toHaveLength(2)
    expect(error).not.toHaveBeenCalled()
  })
})
