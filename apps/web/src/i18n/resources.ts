import type { admin } from './locales/de/admin.ts'
import type { auth } from './locales/de/auth.ts'
import type { board } from './locales/de/board.ts'
import type { calendar } from './locales/de/calendar.ts'
import type { common } from './locales/de/common.ts'
import type { contact } from './locales/de/contact.ts'
import type { customPreset } from './locales/de/customPreset.ts'
import type { dialogs } from './locales/de/dialogs.ts'
import type { issues } from './locales/de/issues.ts'
import type { landing } from './locales/de/landing.ts'
import type { legal } from './locales/de/legal.ts'
import type { print } from './locales/de/print.ts'
import type { sharedPlan } from './locales/de/sharedPlan.ts'
import type { start } from './locales/de/start.ts'

/**
 * German is the reference: English files use `Messages<typeof de…>`, so a missing or extra key fails the typecheck.
 * The files are loaded on demand (see index.ts); this module only describes their shape.
 */
export type Resources = {
  admin: typeof admin
  auth: typeof auth
  board: typeof board
  calendar: typeof calendar
  common: typeof common
  contact: typeof contact
  customPreset: typeof customPreset
  dialogs: typeof dialogs
  issues: typeof issues
  landing: typeof landing
  legal: typeof legal
  print: typeof print
  sharedPlan: typeof sharedPlan
  start: typeof start
}

export const defaultNS = 'common'

/** What the board, start and sign-in screens use, including code outside components; loaded before the first render. */
export const coreNamespaces: (keyof Resources)[] = [
  'common',
  'customPreset',
  'board',
  'dialogs',
  'issues',
  'auth',
  'start',
  'print',
]

/** Everything else (admin, legal, calendar, landing, contact, shared plan) loads when its page first renders. */
export const allNamespaces: (keyof Resources)[] = [
  'admin',
  'auth',
  'board',
  'calendar',
  'common',
  'contact',
  'customPreset',
  'dialogs',
  'issues',
  'landing',
  'legal',
  'print',
  'sharedPlan',
  'start',
]
