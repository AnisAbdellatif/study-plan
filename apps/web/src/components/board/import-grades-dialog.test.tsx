import { createPlanFromPreset, type Plan, type PlanModule } from '@study-plan/shared'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createGuestStore, GuestStoreContext } from '../../store/guest-store.ts'
import { examplePreset } from '../../test/fixtures.ts'
import { ImportGradesDialog } from './import-grades-dialog.tsx'

function makePlan(change: (module: PlanModule) => PlanModule = (module) => module): Plan {
  const plan = createPlanFromPreset(examplePreset, {
    id: 'plan-test',
    startTerm: { season: 'winter', year: 2026 },
    now: new Date('2026-09-13T10:00:00Z'),
  })
  return { ...plan, modules: plan.modules.map(change) }
}

async function open(plan: Plan) {
  const store = createGuestStore(window.localStorage)
  store.replacePlan(plan)
  render(
    <GuestStoreContext.Provider value={store}>
      <ImportGradesDialog plan={plan} open onOpenChange={() => {}} />
    </GuestStoreContext.Provider>,
  )
  const dialog = within(await screen.findByRole('dialog', { name: 'Noten importieren' }))
  const text = dialog.getByLabelText('Text aus dem Notenspiegel')
  return {
    store,
    dialog,
    text,
    user: userEvent.setup(),
    paste: (value: string) => fireEvent.change(text, { target: { value } }),
  }
}

/** A file whose content arrives only when `finish` is called. */
function slowFile() {
  let finish: (content: string) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const file = new File(['x'], 'noten.csv', { type: 'text/csv' })
  file.text = () =>
    new Promise<string>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
  return { file, finish: (content: string) => finish(content), fail: () => fail(new Error('unreadable')) }
}

describe('ImportGradesDialog', () => {
  it('names the modules that lose attempts or dates, and ties the warning to the button', async () => {
    const { dialog, paste } = await open(
      makePlan((module) =>
        module.code === 'INF-101'
          ? {
              ...module,
              attempts: [
                { attemptNo: 1, result: 'failed', grade: 5, date: '2027-02-10' },
                { attemptNo: 2, result: 'passed', grade: 1.3 },
              ],
            }
          : module,
      ),
    )
    const warning = dialog.getByRole('status')
    expect(warning).toBeEmptyDOMElement()

    // The result that counts stays 1.3, but the failed attempt and its date go.
    paste('Modul\tNote\nGrundlagen der Programmierung\t1,3\nAnalysis I\t2,0')
    expect(warning).toHaveTextContent('Bei 1 Modul gehen bisher eingetragene Versuche oder Termine verloren:')
    expect(dialog.getByRole('listitem')).toHaveTextContent(
      'Grundlagen der Programmierung: 1 Versuch, 1 Termin',
    )
    expect(dialog.getByRole('button', { name: '2 Ergebnisse übernehmen' })).toHaveAccessibleDescription(
      /Versuche oder Termine verloren/,
    )
  })

  it('announces the new module when a line is given to another one that loses attempts', async () => {
    const failedBefore: PlanModule['attempts'] = [{ attemptNo: 1, result: 'failed', grade: 5 }]
    const { dialog, paste, user } = await open(
      makePlan((module) =>
        ['INF-101', 'MAT-101'].includes(module.code) ? { ...module, attempts: failedBefore } : module,
      ),
    )
    paste('Modul\tNote\nGrundlagen der Programmierung\t1,3')
    expect(dialog.getByRole('status')).toHaveTextContent('Grundlagen der Programmierung: 1 Versuch')
    await user.selectOptions(dialog.getByLabelText('Modul für Zeile 2'), 'MAT-101')
    expect(dialog.getByRole('status')).toHaveTextContent(/Bei 1 Modul.*Lineare Algebra.*1 Versuch/)
    expect(dialog.getByRole('button', { name: '1 Ergebnis übernehmen' })).toHaveAccessibleDescription(
      /Lineare Algebra/,
    )
  })

  it('warns about nothing when the import repeats what is entered', async () => {
    const { dialog, paste } = await open(
      makePlan((module) =>
        module.code === 'INF-101'
          ? { ...module, attempts: [{ attemptNo: 1, result: 'passed', grade: 1.3 }] }
          : module,
      ),
    )
    paste('Modul\tNote\nGrundlagen der Programmierung\t1,3')
    expect(dialog.getByRole('button', { name: '1 Ergebnis übernehmen' })).toHaveAccessibleDescription('')
    expect(dialog.queryByRole('listitem')).not.toBeInTheDocument()
  })

  it('shows the code of modules with the same name', async () => {
    const { dialog, paste } = await open(
      makePlan((module) => (module.code === 'MAT-102' ? { ...module, name: 'Lineare Algebra I' } : module)),
    )
    paste('Modul\tNote\nLinA 1\t1,7')
    const select = within(dialog.getByLabelText('Modul für Zeile 2'))
    expect(select.getAllByRole('option', { name: 'Lineare Algebra I (MAT-101)' }).length).toBeGreaterThan(0)
    expect(select.getAllByRole('option', { name: 'Lineare Algebra I (MAT-102)' }).length).toBeGreaterThan(0)
    expect(select.getByRole('option', { name: 'Grundlagen der Programmierung' })).toBeInTheDocument()
  })

  it('reads the line again for a module picked by hand', async () => {
    const { dialog, paste, user, store } = await open(makePlan())
    // Matched to a pass/fail module first, which drops the grade.
    paste('Modul\tNote\nSchlüsselqualifikation: Wissenschaftliches Arbeiten\t1,7')
    await user.selectOptions(dialog.getByLabelText('Modul für Zeile 2'), 'Lineare Algebra I')
    await user.click(dialog.getByRole('button', { name: '1 Ergebnis übernehmen' }))
    const attempts = store.getState().plan?.modules.find((module) => module.code === 'MAT-101')?.attempts
    expect(attempts).toEqual([{ attemptNo: 1, result: 'passed', grade: 1.7 }])
  })

  it('keeps newer input when a slow file arrives late', async () => {
    const { dialog, paste, text, user } = await open(makePlan())
    const slow = slowFile()
    await user.upload(dialog.getByLabelText('Oder CSV-Datei auswählen'), slow.file)
    paste('Analysis I\t2,0')
    slow.finish('Lineare Algebra I\t1,7')
    await new Promise((resolve) => setTimeout(resolve))
    expect(text).toHaveValue('Analysis I\t2,0')
  })

  it('says when a file cannot be read', async () => {
    const { dialog, user } = await open(makePlan())
    const slow = slowFile()
    await user.upload(dialog.getByLabelText('Oder CSV-Datei auswählen'), slow.file)
    slow.fail()
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent('Das hat nicht geklappt'))
  })
})
