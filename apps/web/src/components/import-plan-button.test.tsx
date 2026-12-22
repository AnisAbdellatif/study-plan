import { createGuestDocument, createPlanFromPreset, type Plan, setModuleResult } from '@study-plan/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { createGradeSealer } from '../lib/grade-sealer.ts'
import { createGuestStore, GuestStoreContext } from '../store/guest-store.ts'
import { examplePreset } from '../test/fixtures.ts'
import { AnnouncerProvider } from './announcer.tsx'
import { ImportPlanButton } from './import-plan-button.tsx'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

const account = vi.hoisted(() => ({
  signedIn: true,
  mustSaveFirst: (): boolean => false,
  startNewPlan: async () => true,
}))

vi.mock('./account-sync.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account-sync.tsx')>()),
  useAccountSync: () => ({
    user: account.signedIn ? { id: 'u1', email: 'studi@example.org' } : null,
    sync: account,
  }),
}))

const plan = (id: string, name: string) =>
  createPlanFromPreset(examplePreset, {
    id,
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
    name,
  })

/** A picked file whose content arrives when `text` resolves. */
const fileWith = (text: Promise<string>) => Object.assign(new File([], 'plan.json'), { text: () => text })
const fileOf = (document: unknown) => fileWith(Promise.resolve(JSON.stringify(document)))

function renderImport(current?: Plan) {
  const store = createGuestStore(window.localStorage)
  if (current) store.replacePlan(current)
  render(
    <GuestStoreContext.Provider value={store}>
      <AnnouncerProvider>
        <ImportPlanButton />
      </AnnouncerProvider>
    </GuestStoreContext.Provider>,
  )
  const pick = (file: File) =>
    fireEvent.change(screen.getByLabelText('Plan-Datei auswählen'), { target: { files: [file] } })
  return { store, pick, user: userEvent.setup() }
}

const sealed = () =>
  createGradeSealer(appGradeKeyring).seal(
    'u1',
    createGuestDocument(setModuleResult(plan('p1', 'Mit Noten'), 'INF-101', { kind: 'graded', grade: 1.3 })),
  )
const grades = (value: Plan | null | undefined) => JSON.stringify(value ?? null).includes('"grade":1.3')

beforeEach(async () => {
  account.signedIn = true
  account.mustSaveFirst = () => false
  await appGradeKeyring.forgetAll()
  await appGradeKeyring.remember('richtig-langes-passwort', 'u1')
})

describe('importing a plan file', () => {
  it('ignores a slow read once a later file was picked', async () => {
    const { store, pick } = renderImport()
    let finish: (text: string) => void = () => {}
    pick(fileWith(new Promise((resolve) => (finish = resolve))))
    pick(fileOf(createGuestDocument(plan('p2', 'Zweite Datei'))))
    await waitFor(() => expect(store.getState().plan?.name).toBe('Zweite Datei'))
    await act(async () => finish(JSON.stringify(createGuestDocument(plan('p1', 'Erste Datei')))))
    expect(store.getState().plan?.name).toBe('Zweite Datei')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('does not replace a plan that another tab opened after the question', async () => {
    const { store, pick } = renderImport(plan('p1', 'Offen'))
    pick(fileOf(createGuestDocument(plan('p2', 'Datei'))))
    await screen.findByRole('alertdialog', { name: 'Aktuellen Plan ersetzen?' })
    act(() => store.replacePlan(plan('p3', 'Anderer Tab')))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(store.getState().plan?.name).toBe('Anderer Tab')
  })

  const importOverLinked = async (whileAsking = () => {}) => {
    account.mustSaveFirst = () => true
    const view = renderImport(plan('p1', 'Im Konto'))
    view.pick(fileOf(createGuestDocument(plan('p2', 'Datei'))))
    const dialog = await screen.findByRole('alertdialog', { name: 'Neuen Plan öffnen?' })
    expect(dialog).toHaveTextContent('Dein bisheriger Plan bleibt samt Noten in deinem Konto gespeichert.')
    whileAsking()
    await view.user.click(within(dialog).getByRole('button', { name: 'Neuen Plan öffnen' }))
    return view.store
  }

  it('saves and unlinks the account plan before the imported one opens', async () => {
    let openPlanId: string | undefined
    account.startNewPlan = async () => {
      openPlanId = createGuestStore(window.localStorage).getState().plan?.id
      return true
    }
    const store = await importOverLinked()
    await waitFor(() => expect(store.getState().plan?.name).toBe('Datei'))
    expect(openPlanId).toBe('p1')
  })

  it.each([
    [true, 'weil dein Konto gerade nicht erreichbar ist'],
    [false, 'weil du nicht mehr angemeldet bist'],
  ])('keeps the account plan when it cannot be saved (signed in: %s)', async (signedIn, reason) => {
    account.signedIn = signedIn
    account.startNewPlan = async () => false
    const store = await importOverLinked()
    expect(await screen.findByRole('dialog', { name: 'Import fehlgeschlagen' })).toHaveTextContent(reason)
    expect(store.getState().plan?.name).toBe('Im Konto')
  })

  it('keeps a plan that the account refused after the dialog said it stays there', async () => {
    account.startNewPlan = async () => false
    const store = await importOverLinked(() => {
      account.mustSaveFirst = () => false
    })
    expect(await screen.findByRole('dialog', { name: 'Import fehlgeschlagen' })).toBeInTheDocument()
    expect(store.getState().plan?.name).toBe('Im Konto')
  })

  it('reads encrypted grades with the account key of this device', async () => {
    const { store, pick } = renderImport()
    pick(fileOf(await sealed()))
    await waitFor(() => expect(store.getState().plan?.name).toBe('Mit Noten'))
    expect(grades(store.getState().plan)).toBe(true)
  })

  it('says that encrypted grades get lost before importing without them', async () => {
    const { store, pick, user } = renderImport()
    const document = await sealed()
    await appGradeKeyring.forget('u1')
    pick(fileOf(document))
    const dialog = await screen.findByRole('alertdialog', { name: 'Plan ohne Noten importieren?' })
    expect(dialog).toHaveTextContent('Noten in dieser Datei sind verschlüsselt')
    expect(store.getState().plan).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Ohne Noten importieren' }))
    await waitFor(() => expect(store.getState().plan?.name).toBe('Mit Noten'))
  })
})
