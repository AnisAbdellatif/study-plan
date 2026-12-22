import { isModulePassed } from '../engine/progress.ts'
import type { Plan, PlanModule } from './plan.ts'

export type DeadlineKind = 'withdrawal' | 'exam'

export interface DeadlineEvent {
  kind: DeadlineKind
  code: string
  moduleName: string
  /** ISO calendar date, YYYY-MM-DD. */
  date: string
}

const DAY_MS = 24 * 60 * 60 * 1000

function parseIsoDate(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Invalid ISO date "${date}"`)
  // Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999.
  return Date.parse(`${date}T00:00:00Z`)
}

/** Calendar arithmetic in UTC, so time zones and daylight saving never shift a date. */
export const addDays = (date: string, days: number): string =>
  new Date(parseIsoDate(date) + days * DAY_MS).toISOString().slice(0, 10)

export const daysBetween = (from: string, to: string): number =>
  Math.round((parseIsoDate(to) - parseIsoDate(from)) / DAY_MS)

/** The local calendar date of `date` as YYYY-MM-DD. */
export const localIsoDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const KIND_ORDER: Record<DeadlineKind, number> = { withdrawal: 0, exam: 1 }

/** Whether a module is passed. The server, which has no grades, decides by the recorded result instead. */
export type PassedCheck = (module: PlanModule) => boolean

/**
 * Exam dates the student entered, plus the last day to withdraw when the preset defines a withdrawal period.
 * Passed modules have no deadlines left.
 */
export function planDeadlines(
  plan: Plan,
  isPassed: PassedCheck = (module) => isModulePassed(module, plan.rules),
): DeadlineEvent[] {
  const withdrawalDays = plan.preset.withdrawalDaysBeforeExam
  const events: DeadlineEvent[] = []
  for (const module of plan.modules) {
    if (!module.examDate || isPassed(module)) continue
    const base = { code: module.code, moduleName: module.name }
    if (withdrawalDays !== undefined) {
      events.push({ ...base, kind: 'withdrawal', date: addDays(module.examDate, -withdrawalDays) })
    }
    events.push({ ...base, kind: 'exam', date: module.examDate })
  }
  return events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.moduleName.localeCompare(b.moduleName),
  )
}

/** Deadlines from `today` up to and including `today + horizonDays`. */
export function upcomingDeadlines(plan: Plan, today: string, horizonDays: number): DeadlineEvent[] {
  const end = addDays(today, horizonDays)
  return planDeadlines(plan).filter((event) => event.date >= today && event.date <= end)
}

/** How many days ahead of a deadline the reminder e-mail goes out. */
export const REMINDER_LEAD_DAYS: Readonly<Record<DeadlineKind, number>> = { withdrawal: 3, exam: 7 }

/** Deadlines that are due for a reminder on `today`: from the lead time before the date up to the date itself. */
export function dueReminders(
  plan: Plan,
  today: string,
  leadDays: Readonly<Record<DeadlineKind, number>> = REMINDER_LEAD_DAYS,
  isPassed?: PassedCheck,
): DeadlineEvent[] {
  return planDeadlines(plan, isPassed).filter(
    (event) => event.date >= today && daysBetween(today, event.date) <= leadDays[event.kind],
  )
}
