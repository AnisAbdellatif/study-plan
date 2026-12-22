import { createPlanFromPreset, presetSchema } from '@study-plan/shared'
import { afterEach, expect, it, vi } from 'vitest'
import example from '../../../../packages/shared/examples/informatik-bsc-example.json'
import { exportFilename } from './files.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

it('names an export after the local day, also shortly after midnight', () => {
  vi.stubEnv('TZ', 'Europe/Berlin')
  const now = new Date('2026-07-14T22:30:00Z')
  const plan = createPlanFromPreset(presetSchema.parse(example), {
    id: 'p',
    startTerm: { season: 'winter', year: 2026 },
    now,
  })
  expect(exportFilename({ ...plan, name: 'Mein Plan' }, now)).toBe('study-plan-mein-plan-2026-07-15.json')
})
