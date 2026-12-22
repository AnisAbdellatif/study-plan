import type { PresetDiff } from '@study-plan/shared'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PresetDiffList } from './preset-diff.tsx'

it('names every changed field of a module', () => {
  const diff: PresetDiff = {
    added: [],
    removed: [],
    changed: [
      {
        code: 'INF-101',
        name: 'Betriebspraktikum',
        fields: ['credits'],
        otherFields: ['internship', 'alternativeGroup'],
        resultCleared: false,
      },
    ],
    info: [],
    rulesChanged: false,
    areasChanged: false,
    targetGradeCleared: false,
  }
  render(<PresetDiffList diff={diff} />)
  expect(screen.getByRole('listitem')).toHaveTextContent(
    'Betriebspraktikum: Leistungspunkte, Praktikum, Auswahl zwischen Alternativen',
  )
})
