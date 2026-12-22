import {
  addSemester,
  createPlanFromPreset,
  moveModule,
  type Plan,
  type PlanModule,
  setSelfStudy,
} from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppRouter } from '../../router.tsx'
import { createGuestStore, GuestStoreContext } from '../../store/guest-store.ts'
import { examplePreset } from '../../test/fixtures.ts'

function makePlan(change: (module: PlanModule) => PlanModule = (module) => module): Plan {
  const plan = createPlanFromPreset(examplePreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })
  return { ...plan, modules: plan.modules.map(change) }
}

const withAttempts = (attempts: PlanModule['attempts']) =>
  makePlan((module) => (module.code === 'INF-101' ? { ...module, attempts } : module))

function renderBoard(plan: Plan) {
  const store = createGuestStore(window.localStorage)
  store.replacePlan(plan)
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={createAppRouter(createMemoryHistory({ initialEntries: ['/'] }))} />
    </GuestStoreContext.Provider>,
  )
  return { store, user: userEvent.setup() }
}

const column = (name: RegExp) => screen.findByRole('region', { name })
const card = async (name: string) =>
  (await screen.findByRole('heading', { level: 3, name })).closest('li') as HTMLElement

describe('order within a semester', () => {
  it('moves a card up and down from its menu, announces the position and keeps the focus', async () => {
    const plan = makePlan()
    const [first, second] = plan.semesters[0]?.moduleCodes ?? []
    const total = plan.semesters[0]?.moduleCodes.length
    const name = plan.modules.find((module) => module.code === first)?.name ?? ''
    const { store, user } = renderBoard(plan)
    const codes = () => store.getState().plan?.semesters[0]?.moduleCodes.slice(0, 2)
    const menu = async () => user.click(await screen.findByRole('button', { name: `Aktionen für ${name}` }))

    await menu()
    expect(await screen.findByRole('menuitem', { name: 'Nach oben' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(screen.getByRole('menuitem', { name: 'Nach unten' }))
    expect(codes()).toEqual([second, first])
    expect(await screen.findByText(`${name} ist jetzt an Position 2 von ${total}`)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: `Aktionen für ${name}` })).toHaveFocus())

    await menu()
    await user.click(await screen.findByRole('menuitem', { name: 'Nach oben' }))
    expect(codes()).toEqual([first, second])
  })
})

describe('results on the cards', () => {
  it('does not count a withdrawal as an attempt', async () => {
    renderBoard(
      withAttempts([
        { attemptNo: 1, result: 'withdrawn' },
        { attemptNo: 2, result: 'registered' },
      ]),
    )
    const module = await card('Grundlagen der Programmierung')
    expect(module).toHaveTextContent('angemeldet')
    expect(module).not.toHaveTextContent('Versuch')
  })

  it('shows the latest pass when the exam rules count that one', async () => {
    const plan = withAttempts([
      { attemptNo: 1, result: 'passed', grade: 1.3 },
      { attemptNo: 2, result: 'passed', grade: 2 },
    ])
    renderBoard({ ...plan, rules: { ...plan.rules, attemptSelection: 'latest' } })
    expect(within(await card('Grundlagen der Programmierung')).getByText('2,0')).toBeInTheDocument()
  })
})

describe('semester limit', () => {
  it('disables adding a semester to a full plan and says why', async () => {
    let plan = makePlan()
    while (plan.semesters.length < 20) plan = addSemester(plan)
    const { user } = renderBoard(plan)
    await user.click(await screen.findByRole('button', { name: 'Aktionen für 1. Semester' }))
    expect(await screen.findByRole('menuitem', { name: 'Semester danach einfügen' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByText('Mehr als 20 Semester sind nicht möglich')).toBeInTheDocument()
  })
})

describe('the modules not planned yet', () => {
  it('leaves modules the student only learns out of the credits', async () => {
    let plan = moveModule(moveModule(makePlan(), 'INF-101', null), 'MAT-101', null)
    const credits = plan.modules.find((module) => module.code === 'MAT-101')?.credits
    const others = plan.backlog.filter((code) => code !== 'INF-101' && code !== 'MAT-101')
    for (const code of [...others, 'INF-101']) plan = setSelfStudy(plan, code, true)
    renderBoard(plan)
    expect(await column(/^Nicht eingeplant/)).toHaveTextContent(`Nicht eingeplant${credits} ECTS`)
  })

  it('drops the search when the list empties or another plan opens', async () => {
    const plan = moveModule(makePlan(), 'INF-101', null)
    const { store, user } = renderBoard(plan)
    const search = () => screen.findByLabelText('Nicht eingeplante Module durchsuchen')
    await user.type(await search(), 'programm')
    act(() => store.replacePlan({ ...plan, id: 'other-plan' }))
    expect(await search()).toHaveValue('')

    await user.type(await search(), 'programm')
    act(() => store.replacePlan({ ...plan, id: 'other-plan', backlog: [] }))
    expect(screen.queryByLabelText('Nicht eingeplante Module durchsuchen')).not.toBeInTheDocument()
    act(() => store.replacePlan({ ...plan, id: 'other-plan' }))
    expect(await search()).toHaveValue('')
  })

  it('returns the focus to the search field after clearing it', async () => {
    const { user } = renderBoard(moveModule(makePlan(), 'INF-101', null))
    const search = await screen.findByLabelText('Nicht eingeplante Module durchsuchen')
    await user.type(search, 'x')
    await user.click(screen.getByRole('button', { name: 'Suche leeren' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
  })
})

describe('scrolling to a semester', () => {
  const original = Element.prototype.scrollIntoView
  afterEach(() => {
    Element.prototype.scrollIntoView = original
  })

  it('leaves the page where it is on load, and moves the focus along with a jump', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const { user } = renderBoard(makePlan())
    const second = await column(/^2\. Semester/)
    expect(scrollIntoView).not.toHaveBeenCalled()

    const jumps = screen.getByRole('navigation', { name: 'Zu Semester springen' })
    await user.click(within(jumps).getAllByRole('button')[1] as HTMLElement)
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(within(second).getByRole('heading', { level: 2 })).toHaveFocus()
  })
})
