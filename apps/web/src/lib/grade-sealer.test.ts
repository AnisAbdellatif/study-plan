import { createGuestDocument, createPlanFromPreset, setModuleResult } from '@study-plan/shared'
import { expect, it } from 'vitest'
import { examplePreset } from '../test/fixtures.ts'
import { GradeKeyring, memoryKeyStore } from './grade-keys.ts'
import { createGradeSealer, openExportedPlans } from './grade-sealer.ts'

it('opens the exported plans it can and leaves the others as the server sent them', async () => {
  const sealerFor = async (password: string) => {
    const keyring = new GradeKeyring(memoryKeyStore(), { iterations: 1000 })
    await keyring.remember(password, 'u1')
    return createGradeSealer(keyring)
  }
  const mine = await sealerFor('aktuelles-passwort')
  const earlier = await sealerFor('frueheres-passwort')
  const plan = setModuleResult(
    createPlanFromPreset(examplePreset, {
      id: 'plan-test',
      startTerm: { season: 'winter', year: 2026 },
      now: new Date('2026-09-13T10:00:00Z'),
    }),
    'INF-101',
    { kind: 'graded', grade: 1.3 },
  )
  const readable = { id: 'a', document: await mine.seal('u1', createGuestDocument(plan)) }
  const unreadable = { id: 'b', document: await earlier.seal('u1', createGuestDocument(plan)) }

  const { plans } = await openExportedPlans({ plans: [readable, unreadable] }, mine, 'u1')
  expect(plans[0]?.document.plan).toEqual(plan)
  expect(plans[0]?.document).not.toHaveProperty('encryptedGrades')
  expect(plans[1]).toEqual(unreadable)
})
