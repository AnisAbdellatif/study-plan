import { type CustomPresetResult, parseCustomPreset, presetSchema } from '@study-plan/shared'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import example from '../../../../../packages/shared/examples/informatik-bsc-example.json'
import { AnswerPanel, FailureReport } from './answer-panel.tsx'
import { PresetPreview } from './preset-preview.tsx'
import { ProgrammeFileImport } from './programme-file-import.tsx'

/** A file whose content arrives when the test says so. */
function slowFile(name: string) {
  const file = new File([''], name, { type: 'application/json' })
  let finish: (text: string) => void = () => {}
  file.text = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  return { file, finish: (text: string) => act(async () => finish(text)) }
}

function Panel() {
  const [answer, setAnswer] = useState('')
  return <AnswerPanel answer={answer} onAnswerChange={setAnswer} onCheck={() => {}} result={null} />
}

function Import() {
  const [result, setResult] = useState<CustomPresetResult | null>(null)
  return (
    <ProgrammeFileImport result={result} onResult={setResult}>
      <p>Plan anlegen</p>
    </ProgrammeFileImport>
  )
}

it('ignores a file that is read after a newer answer was typed', async () => {
  const user = userEvent.setup()
  render(<Panel />)
  const slow = slowFile('alt.json')
  await user.upload(screen.getByLabelText('Datei mit der Antwort auswählen'), slow.file)
  const field = screen.getByLabelText('Antwort des Sprachmodells')
  await user.type(field, 'neu')
  await slow.finish('alt')
  expect(field).toHaveValue('neu')

  const next = slowFile('neu.json')
  await user.upload(screen.getByLabelText('Datei mit der Antwort auswählen'), next.file)
  await next.finish('aus der Datei')
  expect(field).toHaveValue('aus der Datei')
})

it('drops the previous programme file at once and ignores its late answer', async () => {
  const user = userEvent.setup()
  render(<Import />)
  const input = screen.getByLabelText('Studiengangsdatei (JSON) auswählen')
  await user.upload(input, new File([JSON.stringify(example)], 'a.json', { type: 'application/json' }))
  expect(await screen.findByText('Plan anlegen')).toBeInTheDocument()

  const b = slowFile('b.json')
  const c = slowFile('c.json')
  await user.upload(input, b.file)
  expect(screen.queryByText('Plan anlegen')).not.toBeInTheDocument()
  await user.upload(input, c.file)
  await c.finish('{}')
  await b.finish(JSON.stringify(example))
  expect(screen.getByText('Geladen: c.json')).toBeInTheDocument()
  expect(screen.queryByText('Plan anlegen')).not.toBeInTheDocument()
})

it('introduces the English messages and shows the whole report when copying fails', async () => {
  const user = userEvent.setup()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    configurable: true,
  })
  const failure = parseCustomPreset('{"modules": []}', null, 'x')
  if (failure.success) throw new Error('expected a failure')
  render(<FailureReport failure={failure} />)
  const details = screen.getByRole('region', { name: 'Technische Details (auf Englisch):' })
  expect(details).toHaveAttribute('tabindex', '0')
  expect(within(details).getAllByRole('listitem').length).toBeGreaterThan(0)

  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Fehlerbericht für das Sprachmodell kopieren' }))
  const report = await screen.findByRole<HTMLTextAreaElement>('textbox', {
    name: 'Fehlerbericht zum Markieren und Kopieren',
  })
  for (const issue of failure.issues) expect(report.value).toContain(issue.message)
})

it('warns about graded modules the grade calculation leaves out', () => {
  const preset = presetSchema.parse(example)
  const { rerender } = render(<PresetPreview preset={preset} warnings={[]} />)
  expect(screen.queryByText('Bitte prüfen')).not.toBeInTheDocument()
  rerender(<PresetPreview preset={preset} warnings={[]} notInAverage={['INF-101', 'INF-102']} />)
  expect(screen.getByText(/2 benotete Module fehlen in der Notenberechnung.*INF-101, INF-102/)).toBeVisible()
})
