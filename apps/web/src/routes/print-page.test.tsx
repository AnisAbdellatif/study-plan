import {
  addCustomModule,
  createPlanFromPreset,
  groupModuleCodes,
  moveModule,
  type Plan,
  setModuleResult,
  setSelfStudy,
  setSemesterKind,
} from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/index.ts'
import { createAppRouter } from '../router.tsx'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { examplePreset, luhPreset } from '../test/fixtures.ts'

function makePlan(): { plan: Plan; code: string; name: string } {
  const base = createPlanFromPreset(examplePreset, {
    id: 'plan-print',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })
  const code = base.semesters[0]?.moduleCodes.find(
    (candidate) => base.modules.find((module) => module.code === candidate)?.grading === 'graded',
  )
  const module = base.modules.find((candidate) => candidate.code === code)
  if (!code || !module) throw new Error('the example needs a graded module in semester 1')
  return { plan: setModuleResult(base, code, { kind: 'graded', grade: 1.3 }), code, name: module.name }
}

function renderAt(path: string, plan?: Plan) {
  const store = createGuestStore(window.localStorage)
  if (plan) store.replacePlan(plan)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={router} />
    </GuestStoreContext.Provider>,
  )
  return { router, user: userEvent.setup() }
}

beforeEach(async () => {
  window.localStorage.clear()
  await i18n.changeLanguage('de')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('print page', () => {
  it('is where the board menu leads', async () => {
    const { plan } = makePlan()
    const { router, user } = renderAt('/', plan)
    await user.click(await screen.findByRole('button', { name: 'Weitere Aktionen' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Drucken oder als PDF speichern' }))
    // The board's own heading also carries the plan name, so wait for the sheet itself.
    const sheet = await screen.findByRole('article', { name: 'Studienverlaufsplan' })
    expect(within(sheet).getByRole('heading', { level: 1, name: plan.name })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/print')
  })

  it('lays out the whole plan with semesters, areas and results, and prints on request', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const { plan, name } = makePlan()
    const { user } = renderAt('/print', plan)

    const sheet = await screen.findByRole('article', { name: 'Studienverlaufsplan' })
    expect(within(sheet).getByRole('heading', { level: 1, name: plan.name })).toBeInTheDocument()
    for (const index of plan.semesters.keys()) {
      expect(
        within(sheet).getByRole('heading', { level: 3, name: new RegExp(`^${index + 1}\\. Fachsemester`) }),
      ).toBeInTheDocument()
    }
    expect(within(sheet).getByRole('heading', { name: 'Bereiche' })).toBeInTheDocument()
    const row = within(sheet).getByText(name).closest('tr')
    if (!row) throw new Error('expected a table row for the graded module')
    expect(within(row).getByText('1,3')).toBeInTheDocument()
    expect(within(sheet).getByText('Aktueller Schnitt')).toBeInTheDocument()
    expect(document.title).toBe(`${plan.name} – Studienverlaufsplan`)

    await user.click(screen.getByRole('button', { name: 'Drucken' }))
    expect(print).toHaveBeenCalledOnce()
  })

  it('hides grades on request but keeps whether a module is passed', async () => {
    const { plan, name } = makePlan()
    const { user } = renderAt('/print', plan)
    await user.click(await screen.findByRole('checkbox', { name: 'Noten anzeigen' }))

    const row = screen.getByText(name).closest('tr')
    if (!row) throw new Error('expected a table row for the graded module')
    expect(within(row).queryByText('1,3')).not.toBeInTheDocument()
    expect(within(row).getByText('bestanden')).toBeInTheDocument()
    expect(screen.queryByText('Aktueller Schnitt')).not.toBeInTheDocument()
    expect(screen.getByText('Semester im Plan')).toBeInTheDocument()
  })

  it('sends visitors without a plan home', async () => {
    const { router } = renderAt('/print')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Dein Studium, klar geplant.' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
  })

  it('is translated', async () => {
    await i18n.changeLanguage('en')
    const { plan } = makePlan()
    renderAt('/print', plan)
    expect(await screen.findByRole('article', { name: 'Study plan' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: /^Subject semester 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
  })

  it('switches to a landscape overview with the semesters side by side', async () => {
    const { plan, name } = makePlan()
    const { router, user } = renderAt('/print', plan)
    const portrait = await screen.findByRole('radio', { name: 'Hochformat' })
    expect(portrait).toBeChecked()
    expect(document.querySelector('style')?.textContent).toContain('A4 portrait')

    await user.click(screen.getByRole('radio', { name: 'Querformat' }))
    expect(await screen.findByRole('radio', { name: 'Querformat' })).toBeChecked()
    expect(router.state.location.search).toEqual({ orientation: 'landscape' })
    const sheet = screen.getByRole('article', { name: 'Studienverlaufsplan' })
    expect(sheet).toHaveAttribute('data-orientation', 'landscape')
    expect(document.querySelector('style')?.textContent).toContain('A4 landscape')

    // Every semester is a column with its modules as cards; results stay visible.
    for (const index of plan.semesters.keys()) {
      expect(
        within(sheet).getByRole('heading', { level: 3, name: `${index + 1}. Fachsemester` }),
      ).toBeInTheDocument()
    }
    const card = within(sheet).getByText(name).closest('li')
    if (!card) throw new Error('expected a card for the graded module')
    expect(within(card).getByText('1,3')).toBeInTheDocument()
    expect(within(sheet).getByRole('heading', { name: /^Bereiche/ })).toBeInTheDocument()
  })

  it('opens straight in landscape from the link', async () => {
    const { plan } = makePlan()
    renderAt('/print?orientation=landscape', plan)
    expect(await screen.findByRole('article', { name: 'Studienverlaufsplan' })).toHaveAttribute(
      'data-orientation',
      'landscape',
    )
    expect(screen.getByRole('radio', { name: 'Querformat' })).toBeChecked()
  })
})

describe.each(['portrait', 'landscape'])('the %s sheet', (orientation) => {
  const luhPlan = () =>
    createPlanFromPreset(luhPreset, {
      id: 'plan-print',
      startTerm: { season: 'winter', year: 2026 },
      now: new Date('2026-09-13T10:00:00Z'),
    })
  const entryOf = (sheet: HTMLElement, plan: Plan, code: string): HTMLElement => {
    const name = plan.modules.find((module) => module.code === code)?.name ?? code
    const entry = within(sheet).getByText(name).closest<HTMLElement>('tr, li')
    if (!entry) throw new Error(`expected an entry for ${code}`)
    return entry
  }
  const renderSheet = async (plan: Plan) => {
    renderAt(`/print?orientation=${orientation}`, plan)
    return screen.findByRole('article', { name: 'Studienverlaufsplan' })
  }

  it('gives a leave semester its kind and no Fachsemester number', async () => {
    const sheet = await renderSheet(setSemesterKind(luhPlan(), 's2', 'leave'))
    const titles = within(sheet)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent ?? '')
      .filter((title) => /semester/.test(title))
    expect(titles[1]).toMatch(/^Urlaubssemester/)
    expect(titles[2]).toMatch(/^2\. Fachsemester/)
  })

  it('marks areas, self-study, groups and own modules in text', async () => {
    const custom = addCustomModule(luhPlan(), {
      name: 'Quanteninformatik',
      credits: 5,
      grading: 'graded',
      countsTowardAverage: true,
      offering: 'both',
      areaId: 'vertiefung-informatik',
    })
    let plan = moveModule(custom.plan, custom.code, 's5')
    plan = groupModuleCodes(moveModule(moveModule(plan, 'VI-AI1', 's5'), 'VI-BSB', 's5'), [
      'VI-AI1',
      'VI-BSB',
    ])
    plan = setSelfStudy(plan, 'GI-GDS', true)
    const sheet = await renderSheet(plan)
    expect(entryOf(sheet, plan, custom.code)).toHaveTextContent('eigenes Modul')
    expect(entryOf(sheet, plan, 'GI-GDS')).toHaveTextContent('zählt nicht')
    expect(entryOf(sheet, plan, 'VI-AI1')).toHaveTextContent('Einer von 2 · zählt als 5 LP')
    expect(within(entryOf(sheet, plan, 'GI-GDS')).getByText('A')).toBeInTheDocument()
    expect(within(entryOf(sheet, plan, custom.code)).getByText('F')).toBeInTheDocument()
    expect(within(sheet).getAllByText('F').length).toBeGreaterThan(3)
  })

  it('shows the result the examination rules pick', async () => {
    const base = luhPlan()
    const plan: Plan = {
      ...base,
      rules: { ...base.rules, attemptSelection: 'latest' },
      modules: base.modules.map((module) =>
        module.code === 'GI-GDS'
          ? {
              ...module,
              attempts: [
                { attemptNo: 1, result: 'passed', grade: 1.3 },
                { attemptNo: 2, result: 'passed', grade: 2.7 },
              ],
            }
          : module,
      ),
    }
    expect(entryOf(await renderSheet(plan), plan, 'GI-GDS')).toHaveTextContent('2,7')
  })
})
