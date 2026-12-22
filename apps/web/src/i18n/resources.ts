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

type Namespace = keyof Resources

/** On every page: the header, the footer and the account menu with its sign-out dialogs. */
const baseNamespaces: Namespace[] = ['common', 'auth', 'board']

const landingNamespaces: Namespace[] = ['landing', 'start']
const boardNamespaces: Namespace[] = ['issues', 'dialogs', 'start']

/** What each page adds, by the first part of its path. */
const pageNamespaces = new Map<string, Namespace[]>([
  ['about', landingNamespaces],
  ['admin', ['admin']],
  ['calendar', ['calendar']],
  ['contact', ['contact']],
  ['legal-notice', ['legal']],
  ['plan', ['customPreset', 'dialogs', 'start']],
  ['print', ['print']],
  ['privacy', ['legal']],
  ['shared', ['sharedPlan']],
  ['start', ['start', 'customPreset', 'dialogs']],
])

/**
 * The messages a page needs before it renders. Texts made outside components (lib/issues.ts on the board) can't wait
 * for theirs, so a namespace used that way must be listed here.
 */
export function namespacesFor(pathname: string, hasPlan: boolean): Namespace[] {
  const page = pathname.split('/')[1] ?? ''
  if (page === '') return [...baseNamespaces, ...(hasPlan ? boardNamespaces : landingNamespaces)]
  return [...baseNamespaces, ...(pageNamespaces.get(page) ?? [])]
}

export const allNamespaces: Namespace[] = [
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
