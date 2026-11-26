import { createPlanFromPreset, type Plan } from '@study-plan/shared'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppRouter } from '../../router.tsx'
import { createGuestStore, GuestStoreContext } from '../../store/guest-store.ts'
import { luhPreset } from '../../test/fixtures.ts'

const makePlan = (): Plan =>
  createPlanFromPreset(luhPreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })

function renderBoard() {
  const store = createGuestStore(window.localStorage)
  store.replacePlan(makePlan())
  render(
    <GuestStoreContext.Provider value={store}>
      <RouterProvider router={createAppRouter(createMemoryHistory({ initialEntries: ['/'] }))} />
    </GuestStoreContext.Provider>,
  )
  return { store, user: userEvent.setup() }
}

const first = () => {
  const plan = makePlan()
  const code = plan.semesters[0]?.moduleCodes[0] ?? ''
  const module = plan.modules.find((item) => item.code === code)
  if (!module) throw new Error('expected a module in the first semester')
  return module
}

describe('undoing a board change', () => {
  it('goes back one step with the button and with Ctrl+Z, and announces it', async () => {
    const module = first()
    const { store, user } = renderBoard()
    const region = await screen.findByRole('region', { name: /^1\. Semester/ })
    await user.click(within(region).getByRole('button', { name: `Aktionen für ${module.name}` }))
    await user.click(await screen.findByRole('menuitem', { name: 'Nur zum Lernen (zählt nicht mit)' }))
    const selfStudy = () =>
      store.getState().plan?.modules.find((item) => item.code === module.code)?.selfStudy
    await waitFor(() => expect(selfStudy()).toBe(true))

    await user.click(await screen.findByRole('button', { name: 'Rückgängig' }))
    expect(selfStudy()).toBeUndefined()
    expect(await screen.findByText('Letzte Änderung rückgängig gemacht')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).not.toBeInTheDocument()

    await user.click(within(region).getByRole('button', { name: `Aktionen für ${module.name}` }))
    await user.click(await screen.findByRole('menuitem', { name: 'Nur zum Lernen (zählt nicht mit)' }))
    await waitFor(() => expect(selfStudy()).toBe(true))
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(selfStudy()).toBeUndefined())
  })
})

describe('focus after a card menu action', () => {
  it('returns to the card menu button', async () => {
    const module = first()
    const { user } = renderBoard()
    const region = await screen.findByRole('region', { name: /^1\. Semester/ })
    await user.click(within(region).getByRole('button', { name: `Aktionen für ${module.name}` }))
    await user.click(await screen.findByRole('menuitem', { name: 'Nur zum Lernen (zählt nicht mit)' }))
    await waitFor(() =>
      expect(within(region).getByRole('button', { name: `Aktionen für ${module.name}` })).toHaveFocus(),
    )
  })
})
