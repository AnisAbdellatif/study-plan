import type { ModuleRecord, RulesForAttempts } from './compute.ts'
import { toHalves } from './units.ts'

export interface CreditProgress {
  /** Credits of all passed modules, graded or not. */
  earnedCredits: number
  /** Credits of passed graded modules. */
  gradedCredits: number
  requiredCredits: number
}

/**
 * A graded module follows its grades. A passed attempt without a grade counts too: grades that could not be
 * decrypted are missing, but the module is still passed. The average leaves such a module out.
 */
export function isModulePassed(
  record: ModuleRecord,
  rules: Pick<RulesForAttempts, 'passThreshold'>,
): boolean {
  return record.attempts.some((attempt) =>
    record.grading === 'graded' && attempt.grade !== undefined
      ? attempt.grade <= rules.passThreshold
      : attempt.result === 'passed',
  )
}

export function computeCreditProgress(
  records: Iterable<ModuleRecord>,
  rules: RulesForAttempts,
  requiredCredits: number,
): CreditProgress {
  let earnedHalves = 0
  let gradedHalves = 0
  for (const record of records) {
    if (!isModulePassed(record, rules)) continue
    const halves = toHalves(record.credits)
    earnedHalves += halves
    if (record.grading === 'graded') gradedHalves += halves
  }
  return { earnedCredits: earnedHalves / 2, gradedCredits: gradedHalves / 2, requiredCredits }
}
