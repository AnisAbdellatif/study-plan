import type { AttemptEntry } from './attempts.ts'
import type { ResultEntry } from './operations.ts'
import type { Plan, PlanModule } from './plan.ts'

/**
 * - matched: one module and a result that fits it
 * - ambiguous: a result, and several modules could be meant
 * - unmatched: a result, but no module fits
 * - invalid: a module fits, but the result does not (e.g. a grade that is not allowed, or "bestanden" for a graded
 *   module) or stays unclear (null), e.g. a lone 5,0 that is also the module's credits
 * - no_result: no grade or pass/fail marker, e.g. a table header; ignored
 */
export type ImportRowStatus = 'matched' | 'ambiguous' | 'unmatched' | 'invalid' | 'no_result'

export interface ImportRow {
  line: number
  text: string
  status: ImportRowStatus
  result: ResultEntry | null
  moduleCode: string | null
  /** Module codes that could be meant, best first. Set for ambiguous rows. */
  candidates: string[]
}

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[äöüß]/g, (char) => UMLAUTS[char] ?? char)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/_/g, ' ')
    // Decimals and dates stay one word, so the 1 of a grade 1,3 is not the 1 of "Analysis 1".
    .replace(/(\d)[.,](?=\d)/g, '$1_')
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()

const tokensOf = (value: string): Set<string> => new Set(normalize(value).split(' ').filter(Boolean))

/** A number with one decimal, like 1,3 or 8.0, that is not part of a longer number or a date. */
const DECIMAL = /(?<![\d.,])(\d{1,3})[.,](\d)(?![\d.,])/g
/** Credits the line labels as such: "8,0 LP", "5 ECTS" or "LP: 5,0". */
const LABELLED_CREDITS =
  /(?<![\d.,])\d+(?:[.,]\d+)?\s*(?:lp|ects|cp|kp|credits?)\b(?!\s*[:=])|\b(?:lp|ects|cp|kp|credits?)\s*[:=]\s*\d+(?:[.,]\d+)?(?![\d.,])/gi
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g
// Checked before PASSED, so "not passed" and "did not pass" count as failed.
const FAILED = /\b(nicht\s+bestanden|nb|not\s+passed|did\s+not\s+pass|failed|fail)\b/i
const PASSED = /\b(bestanden|be|bst|passed|pass)\b/i

// AN is the status code of transcripts; in lower case it is an ordinary word.
const REGISTERED = /\bAN\b|\b[Aa]ngemeldet\b|\b[Rr]egistered\b/

type RawResult = { kind: 'grade'; grade: number } | { kind: 'passed' } | { kind: 'failed' }

/**
 * The result a line states for a module with `credits` (unknown until the line has a module), null when it states
 * none, and `unclear` when a number could be the grade or something else, so the student has to decide.
 */
function readResult(
  text: string,
  { passThreshold }: Plan['rules'],
  credits?: number,
): RawResult | 'unclear' | null {
  const marker = FAILED.test(text) ? 'failed' : PASSED.test(text) ? 'passed' : null
  const registered = marker === null && REGISTERED.test(text)
  const unlabelled = text.replace(LABELLED_CREDITS, ' ')
  const decimals = [...unlabelled.matchAll(DECIMAL)].map((match) => Number(`${match[1]}.${match[2]}`))
  const mayHoldCredits = credits !== undefined && unlabelled === text && decimals.includes(credits)
  const isLone = decimals.length === 1 && !marker && !registered
  if (mayHoldCredits && !isLone) decimals.splice(decimals.indexOf(credits), 1)
  const grades = [...new Set(decimals.filter((value) => value >= 1 && value < 6))]

  if (marker) {
    // "5,0 bestanden" states a pass, whatever the number is; "1,3 nicht bestanden" contradicts itself.
    const fitting = grades.filter((grade) => grade <= passThreshold === (marker === 'passed'))
    if (fitting.length === 1 && fitting[0] !== undefined) return { kind: 'grade', grade: fitting[0] }
    return fitting.length === 0 && (marker === 'passed' || grades.length === 0) ? { kind: marker } : 'unclear'
  }
  const [grade] = grades
  if (grade === undefined) return mayHoldCredits && !registered ? 'unclear' : null
  if (grades.length > 1) return 'unclear'
  if (grade > passThreshold && registered) return null
  // A lone number equal to the credits is not enough to record a fail.
  if (grade > passThreshold && mayHoldCredits && isLone) return 'unclear'
  return { kind: 'grade', grade }
}

const asEntry = (raw: RawResult | 'unclear'): ResultEntry | null => {
  if (raw === 'unclear') return null
  return raw.kind === 'grade' ? { kind: 'graded', grade: raw.grade } : { kind: raw.kind }
}

function fitResult(raw: RawResult, module: PlanModule, plan: Plan): ResultEntry | null {
  const { passThreshold, allowedValues } = plan.rules
  if (module.grading === 'pass_fail') {
    if (raw.kind === 'grade') return { kind: raw.grade <= passThreshold ? 'passed' : 'failed' }
    return { kind: raw.kind }
  }
  if (raw.kind === 'passed') return null
  if (raw.kind === 'failed')
    return allowedValues.includes(5) ? { kind: 'graded', grade: 5 } : { kind: 'failed' }
  return allowedValues.includes(raw.grade) ? { kind: 'graded', grade: raw.grade } : null
}

interface ModuleMatch {
  code: string
  score: number
  size: number
}

/** How much of each module's name (or its code) appears in the line. */
function rankModules(text: string, plan: Plan): ModuleMatch[] {
  const line = text.replace(LABELLED_CREDITS, ' ').replace(ISO_DATE, ' ')
  const lineTokens = tokensOf(line)
  const normalizedLine = ` ${normalize(line)} `
  return plan.modules
    .map((module) => {
      if (normalizedLine.includes(` ${normalize(module.code)} `))
        return { code: module.code, score: 1, size: 99 }
      const nameTokens = [...tokensOf(module.name)]
      const found = nameTokens.filter((token) => lineTokens.has(token)).length
      return {
        code: module.code,
        score: nameTokens.length === 0 ? 0 : found / nameTokens.length,
        size: nameTokens.length,
      }
    })
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || b.size - a.size)
}

const PARTIAL_MATCH = 0.75

/** Reads pasted text or CSV, one exam per line, and matches each line to a module of the plan. */
export function parseGradeImport(text: string, plan: Plan): ImportRow[] {
  const modules = new Map(plan.modules.map((module) => [module.code, module]))
  return text.split(/\r?\n/).flatMap((raw, index): ImportRow[] => {
    const line = raw.trim()
    if (line === '') return []
    const base = { line: index + 1, text: line }
    const noResult: ImportRow = {
      ...base,
      status: 'no_result',
      result: null,
      moduleCode: null,
      candidates: [],
    }
    const lineResult = readResult(line, plan.rules)
    if (!lineResult) return [noResult]

    const ranked = rankModules(line, plan)
    const full = ranked.filter((match) => match.score === 1)
    // Among complete matches the longest name wins ("Mathematik II" over "Mathematik"), unless it is a tie.
    const [first, second] = full
    const chosen = first && (!second || first.size > second.size) ? first : undefined

    if (!chosen) {
      const candidates = (
        full.length > 0 ? full : ranked.filter((match) => match.score >= PARTIAL_MATCH)
      ).map((m) => m.code)
      return [
        {
          ...base,
          status: candidates.length > 0 ? 'ambiguous' : 'unmatched',
          result: asEntry(lineResult),
          moduleCode: null,
          candidates,
        },
      ]
    }

    const module = modules.get(chosen.code)
    const rawResult = readResult(line, plan.rules, module?.credits)
    if (!rawResult) return [noResult]
    const result = module && rawResult !== 'unclear' ? fitResult(rawResult, module, plan) : null
    return [
      {
        ...base,
        status: result ? 'matched' : 'invalid',
        result: result ?? asEntry(rawResult),
        moduleCode: chosen.code,
        candidates: [],
      },
    ]
  })
}

/** Adapts a result to a module the student picked by hand, or null when it cannot fit. */
export function fitImportResult(result: ResultEntry, module: PlanModule, plan: Plan): ResultEntry | null {
  if (result.kind === 'open') return null
  const raw: RawResult =
    result.kind === 'graded' ? { kind: 'grade', grade: result.grade } : { kind: result.kind }
  return fitResult(raw, module, plan)
}

/**
 * The result of a line for a module the student picked by hand, or null when it cannot fit. Reads the line again,
 * because `row.result` is already adapted to the module matched first and may have lost the grade.
 */
export function fitImportRow(
  row: Pick<ImportRow, 'text'>,
  module: PlanModule,
  plan: Plan,
): ResultEntry | null {
  const raw = readResult(row.text, plan.rules, module.credits)
  return raw && raw !== 'unclear' ? fitResult(raw, module, plan) : null
}

const rank = (entry: ResultEntry, passThreshold: number): number => {
  switch (entry.kind) {
    case 'graded':
      return entry.grade <= passThreshold ? 100 - entry.grade * 10 : 10
    case 'passed':
      return 50
    case 'failed':
      return 5
    case 'open':
      return 0
  }
}

const passes = (entry: ResultEntry, passThreshold: number): boolean =>
  entry.kind === 'passed' || (entry.kind === 'graded' && entry.grade <= passThreshold)

/**
 * Several lines for the same module are attempts, e.g. a failed exam and a later pass.
 * The best one wins: a passing grade over a pass, a pass over a fail, a better grade over a worse one. When the
 * exam rules count the latest pass, the last passing line wins instead.
 */
export function mergeImportResults(
  assignments: readonly { moduleCode: string; result: ResultEntry }[],
  plan: Plan,
): Map<string, ResultEntry> {
  const { attemptSelection, passThreshold } = plan.rules
  const merged = new Map<string, ResultEntry>()
  for (const { moduleCode, result } of assignments) {
    const current = merged.get(moduleCode)
    if (
      !current ||
      rank(result, passThreshold) > rank(current, passThreshold) ||
      (attemptSelection === 'latest' && passes(result, passThreshold))
    ) {
      merged.set(moduleCode, result)
    }
  }
  return merged
}

/**
 * Rebuilds each module's attempt history from the import: results that did not pass in the order they appear,
 * then the best passing result. When the exam rules count the latest pass, every line stays in its order.
 */
export function mergeImportAttempts(
  assignments: readonly { moduleCode: string; result: ResultEntry }[],
  plan: Plan,
): Map<string, AttemptEntry[]> {
  const { attemptSelection, passThreshold: threshold } = plan.rules
  const attempts = new Map<string, AttemptEntry[]>()
  for (const { moduleCode, result } of assignments) {
    if (result.kind === 'open') continue
    const list = attempts.get(moduleCode) ?? []
    if (attemptSelection === 'latest' || !passes(result, threshold)) list.push(result)
    attempts.set(moduleCode, list)
  }
  if (attemptSelection === 'latest') return attempts
  for (const [code, best] of mergeImportResults(assignments, plan)) {
    if (best.kind !== 'open' && passes(best, threshold)) attempts.get(code)?.push(best)
  }
  return attempts
}
