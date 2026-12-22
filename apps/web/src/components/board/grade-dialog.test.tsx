import { createPlanFromPreset, findModule, type Plan, type PlanModule } from '@study-plan/shared'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { examplePreset } from '../../test/fixtures.ts'
import { GradeDialog } from './grade-dialog.tsx'

const CODE = 'INF-101'

function planWith(attempts: PlanModule['attempts'], id = 'plan-test'): Plan {
  const plan = createPlanFromPreset(examplePreset, {
    id,
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })
  return { ...plan, modules: plan.modules.map((m) => (m.code === CODE ? { ...m, attempts } : m)) }
}

function open(plan: Plan) {
  const onSave = vi.fn()
  const onClose = vi.fn()
  const dialog = (current: Plan) => (
    <GradeDialog module={findModule(current, CODE)} plan={current} onSave={onSave} onClose={onClose} />
  )
  const { rerender } = render(dialog(plan))
  return { onSave, onClose, user: userEvent.setup(), show: (next: Plan) => rerender(dialog(next)) }
}

describe('GradeDialog', () => {
  it('shows and keeps a pass whose grade was lost, and offers it only for that attempt', async () => {
    const { onSave, user } = open(planWith([{ attemptNo: 1, result: 'passed' }]))
    const select = await screen.findByLabelText('Note')
    expect(select).toHaveDisplayValue('Bestanden')

    await user.selectOptions(select, 'Angemeldet')
    await user.selectOptions(select, 'Bestanden')
    await user.click(screen.getByRole('button', { name: 'Weiteren Versuch eintragen' }))
    const second = screen.getByLabelText('Note im 2. Versuch')
    expect(within(second).queryByRole('option', { name: 'Bestanden' })).not.toBeInTheDocument()
    await user.selectOptions(second, '1,3')

    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave.mock.calls[0]?.[1]).toEqual([{ kind: 'passed' }, { kind: 'graded', grade: 1.3 }])
  })

  it('shows a stored grade outside the scale of the programme', async () => {
    const { onSave, user } = open(planWith([{ attemptNo: 1, result: 'passed', grade: 1.1 }]))
    expect(await screen.findByLabelText('Note')).toHaveDisplayValue('1,1')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave.mock.calls[0]?.[1]).toEqual([{ kind: 'graded', grade: 1.1 }])
  })

  it('keeps the date of an attempt when its result changes', async () => {
    const { onSave, user } = open(planWith([{ attemptNo: 1, result: 'registered', date: '2027-02-10' }]))
    await user.selectOptions(await screen.findByLabelText('Note'), '1,3')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave.mock.calls[0]?.[1]).toEqual([{ kind: 'graded', grade: 1.3, date: '2027-02-10' }])
  })

  it('closes when another plan replaces the one it was opened for', async () => {
    const { onClose, onSave, user, show } = open(planWith([]))
    await user.selectOptions(await screen.findByLabelText('Note'), '1,3')
    show(planWith([], 'other-plan'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(screen.getByLabelText('Note')).toHaveDisplayValue('Noch offen')
    expect(onSave).not.toHaveBeenCalled()
  })
})
