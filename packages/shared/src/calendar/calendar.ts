import { z } from 'zod'
import { CSS_COLOR_NAMES } from './css-colors.ts'

/**
 * Calendar feeds: a student's university calendar (Stud.IP) filtered and renamed into feeds they subscribe to.
 * The server fetches and stores the events; this module holds what both sides need to agree on.
 */

/** One date of the upstream calendar, as the server stores it after reading the feed. */
export interface CalendarEvent {
  /** The upstream UID; stable across fetches. */
  uid: string
  /** The upstream course: its title without the cancellation note, e.g. "Übung: Übung: Analysis I". */
  course: string
  /** The course type as the upstream calendar names it, e.g. "Vorlesung"; empty when the title has none. */
  kind: string
  /** The course title without its type, e.g. "Übung: Analysis I". */
  name: string
  /** Lectures, exercises and groups of one subject share it, e.g. "Analysis I". */
  subject: string
  /** ISO weekday and wall-clock times in Berlin, e.g. "2|15:00|16:30". Weekly dates of a course share it. */
  slot: string
  /** UTC instants as ISO strings. */
  start: string
  end: string
  location: string
  description: string
  cancelled: boolean
}

/**
 * Colours for subjects: CSS colour names (what RFC 7986 COLOR allows), their hex value for previews and Apple
 * Calendar, and the round emoji that can stand in for them in event titles, which every client shows.
 */
export const CALENDAR_COLORS = [
  { name: 'tomato', hex: '#ff6347', dot: '🔴' },
  { name: 'darkorange', hex: '#ff8c00', dot: '🟠' },
  { name: 'gold', hex: '#ffd700', dot: '🟡' },
  { name: 'mediumseagreen', hex: '#3cb371', dot: '🟢' },
  { name: 'royalblue', hex: '#4169e1', dot: '🔵' },
  { name: 'mediumorchid', hex: '#ba55d3', dot: '🟣' },
  { name: 'sienna', hex: '#a0522d', dot: '🟤' },
  { name: 'slategray', hex: '#708090', dot: '⚫' },
] as const

export type CalendarColorName = (typeof CALENDAR_COLORS)[number]['name']

/** A colour ready for a feed: CSS name for COLOR, hex for previews and Apple Calendar, round emoji for titles. */
export interface CalendarColor {
  name: string
  hex: string
  dot: string
}

const colorNames = CALENDAR_COLORS.map((color) => color.name) as [CalendarColorName, ...CalendarColorName[]]
const HEX_COLOR = /^#[0-9a-f]{6}$/

/** A preset by name, or any colour the student picks, as #rrggbb. */
export const calendarColorValueSchema = z.union([
  z.enum(colorNames),
  z
    .string()
    .transform((value) => value.toLowerCase())
    .pipe(z.string().regex(HEX_COLOR)),
])

const rgb = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
]

/** Perceived distance between two colours (the "redmean" approximation, good enough to pick a near name). */
function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a)
  const [r2, g2, b2] = rgb(b)
  const mean = (r1 + r2) / 2
  const dr = r1 - r2
  const dg = g1 - g2
  const db = b1 - b2
  return (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db
}

function nearest<T>(hex: string, candidates: readonly T[], hexOf: (candidate: T) => string): T | undefined {
  let best: T | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const distance = colorDistance(hex, hexOf(candidate))
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

const CSS_COLORS = Object.entries(CSS_COLOR_NAMES)

/**
 * A preset or custom colour as feeds need it. Calendar files only allow CSS colour names (RFC 7986), so a custom
 * colour goes out as the nearest name; Apple Calendar and the page use its exact value.
 */
export function calendarColor(value: string | undefined): CalendarColor | undefined {
  if (!value) return undefined
  const preset = CALENDAR_COLORS.find((color) => color.name === value)
  if (preset) return preset
  const hex = value.toLowerCase()
  if (!HEX_COLOR.test(hex)) return undefined
  const [name = 'gray'] = nearest(hex, CSS_COLORS, ([, cssHex]) => cssHex) ?? []
  const dot = nearest(hex, CALENDAR_COLORS, (color) => color.hex)?.dot ?? '⚫'
  return { name, hex, dot }
}

export const isPresetColor = (value: string | undefined): boolean =>
  CALENDAR_COLORS.some((color) => color.name === value)

const key = z.string().min(1).max(500)

export const subjectSettingsSchema = z.object({
  /** Replaces the subject's name in event titles. */
  shortName: z.string().trim().max(80).optional(),
  color: calendarColorValueSchema.optional(),
})

/** What one link contributes: its subjects' names and colours, and the dates the student leaves out. */
export const calendarSelectionSchema = z.object({
  subjects: z.record(key, subjectSettingsSchema).default({}),
  /** Subjects left out of every feed, including courses of them that appear later. */
  excludedSubjects: z.array(key).max(500).default([]),
  /** Upstream courses left out, e.g. the lecture of a subject whose exercise stays. */
  excludedCourses: z.array(key).max(1000).default([]),
  /** Weekly dates of a course left out, as `slotKey(course, slot)`: other exercise groups, for example. */
  excludedSlots: z.array(key).max(2000).default([]),
  /** Single dates left out, by UID. */
  hiddenEvents: z.array(key).max(5000).default([]),
  /**
   * Courses the student put into another subject than the one read from their title, by course: for courses of
   * one Veranstaltung named differently, for example.
   */
  courseSubjects: z.record(key, z.string().trim().min(1).max(200)).default({}),
})

/** How dates look in every feed of the account, and whether changes are mailed. */
export const calendarDisplaySchema = z.object({
  /** Adds the course type to titles, e.g. "Analysis I · Übung". */
  showKind: z.boolean().default(true),
  /** Puts the subject's colour as a round emoji in front of titles. */
  colorDots: z.boolean().default(false),
  /** Cancelled dates stay in the feed with a note in the title, or leave it. */
  cancelled: z.enum(['mark', 'hide']).default('mark'),
  /** E-mails about changed, cancelled and new dates. */
  changeAlerts: z.boolean().default(false),
})

export type CalendarSelection = z.infer<typeof calendarSelectionSchema>
export type CalendarDisplay = z.infer<typeof calendarDisplaySchema>

/** Everything that decides one link's dates in a feed: its selection and the account's display options. */
export const calendarSettingsSchema = calendarSelectionSchema.extend(calendarDisplaySchema.shape)

export type CalendarSettings = z.infer<typeof calendarSettingsSchema>
export type SubjectSettings = z.infer<typeof subjectSettingsSchema>

export const defaultCalendarSettings = (): CalendarSettings => calendarSettingsSchema.parse({})

/** The link's part of settings, e.g. after editing them as a whole. */
export const selectionOf = (settings: CalendarSettings): CalendarSelection => ({
  subjects: settings.subjects,
  excludedSubjects: settings.excludedSubjects,
  excludedCourses: settings.excludedCourses,
  excludedSlots: settings.excludedSlots,
  hiddenEvents: settings.hiddenEvents,
  courseSubjects: settings.courseSubjects,
})

/**
 * A link's dates with the subjects the student gave their courses. Everything after reading the upstream calendar
 * (choices, titles, colours, feeds, alerts) works on these.
 */
export function groupedEvents(
  events: readonly CalendarEvent[],
  selection: Pick<CalendarSelection, 'courseSubjects'>,
): CalendarEvent[] {
  const overrides = selection.courseSubjects
  if (Object.keys(overrides).length === 0) return [...events]
  return events.map((event) => {
    const subject = overrides[event.course]
    return subject && subject !== event.subject ? { ...event, subject } : event
  })
}

/** The settings that apply to the dates of a link. */
export const linkSettings = (display: CalendarDisplay, selection: CalendarSelection): CalendarSettings => ({
  ...selection,
  ...display,
})

export const slotKey = (course: string, slot: string): string => `${course}#${slot}`

/** Course types that say nothing ("other") and stay out of titles. */
const SILENT_KINDS = new Set(['sonstige', 'sonstiges', 'other', 'others'])

/** Whether the student's choices keep the event, before a feed picks its subjects. */
export function isEventIncluded(event: CalendarEvent, settings: CalendarSettings): boolean {
  return (
    !settings.excludedSubjects.includes(event.subject) &&
    !settings.excludedCourses.includes(event.course) &&
    !settings.excludedSlots.includes(slotKey(event.course, event.slot)) &&
    !settings.hiddenEvents.includes(event.uid)
  )
}

/** `isEventIncluded` for many events: the exclusion lists can hold thousands of entries, so they are indexed once. */
export function eventFilter(settings: CalendarSettings): (event: CalendarEvent) => boolean {
  const subjects = new Set(settings.excludedSubjects)
  const courses = new Set(settings.excludedCourses)
  const slots = new Set(settings.excludedSlots)
  const hidden = new Set(settings.hiddenEvents)
  return (event) =>
    !subjects.has(event.subject) &&
    !courses.has(event.course) &&
    !slots.has(slotKey(event.course, event.slot)) &&
    !hidden.has(event.uid)
}

export interface TitleLabels {
  /** Put in front of cancelled dates, e.g. "Entfällt". */
  cancelled: string
}

/** The title an event gets in the feeds, e.g. "🔵 Ana I · Übung". */
export function eventTitle(event: CalendarEvent, settings: CalendarSettings, labels: TitleLabels): string {
  const subject = settings.subjects[event.subject]
  const base = subject?.shortName || event.subject
  const kind =
    settings.showKind && event.kind && !SILENT_KINDS.has(event.kind.toLowerCase()) ? ` · ${event.kind}` : ''
  const dot = settings.colorDots ? calendarColor(subject?.color)?.dot : undefined
  const title = `${dot ? `${dot} ` : ''}${base}${kind}`
  return event.cancelled ? `${labels.cancelled}: ${title}` : title
}

/**
 * The events of one feed: those the student keeps, of the feed's subjects (null: all), cancelled ones only when
 * they are marked rather than hidden. Sorted by start.
 */
export function feedEvents(
  events: readonly CalendarEvent[],
  settings: CalendarSettings,
  subjects: readonly string[] | null,
): CalendarEvent[] {
  const isIncluded = eventFilter(settings)
  const wanted = subjects === null ? null : new Set(subjects)
  return events
    .filter(
      (event) =>
        isIncluded(event) &&
        (wanted === null || wanted.has(event.subject)) &&
        !(event.cancelled && settings.cancelled === 'hide'),
    )
    .sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid))
}

/** Subjects in the order students know them: by name. */
export const calendarSubjects = (events: readonly CalendarEvent[]): string[] =>
  [...new Set(events.map((event) => event.subject))].sort((a, b) => a.localeCompare(b, 'de'))

/**
 * Settings with a colour for every subject that has none yet, picking the least used colours first so subjects
 * stay apart. Existing choices are kept.
 */
export function withSubjectColors<T extends Pick<CalendarSettings, 'subjects'>>(
  settings: T,
  subjects: readonly string[],
): T {
  const missing = subjects.filter((subject) => !settings.subjects[subject]?.color)
  if (missing.length === 0) return settings
  const usage = new Map<CalendarColorName, number>(CALENDAR_COLORS.map((color) => [color.name, 0]))
  for (const subject of subjects) {
    const color = settings.subjects[subject]?.color
    // Custom colours are no preset to avoid.
    if (color && isPresetColor(color))
      usage.set(color as CalendarColorName, (usage.get(color as CalendarColorName) ?? 0) + 1)
  }
  const next = { ...settings.subjects }
  for (const subject of missing) {
    // Stable order: the palette order breaks ties.
    const [color] = [...usage.entries()].sort((a, b) => a[1] - b[1])[0] ?? ['slategray']
    usage.set(color, (usage.get(color) ?? 0) + 1)
    next[subject] = { ...next[subject], color }
  }
  return { ...settings, subjects: next }
}

/** What changed about a date the student keeps, for alerts and the recent changes list. */
export interface CalendarChange {
  kind: 'cancelled' | 'restored' | 'moved' | 'room' | 'added' | 'removed'
  /** The link the date belongs to; missing on changes noticed before links had their own choices. */
  sourceId?: string
  uid: string
  subject: string
  course: string
  /** The date's start and end now, or before it was removed. */
  start: string
  end: string
  /** For moved dates. */
  previousStart?: string
  previousEnd?: string
  location?: string
  /** For room changes. */
  previousLocation?: string
  /** When the server noticed, as an ISO string. */
  detectedAt: string
}

/** A feed as the owner sees it. */
export interface CalendarFeedView {
  id: string
  name: string
  /** The links whose dates the feed shows, as source ids; several mix them into one calendar. */
  sources: string[]
  /** Null: every subject the student keeps. */
  subjects: string[] | null
  /** The subscription URL; it is a secret. */
  url: string
  createdAt: string
}

export type CalendarSourceStatus = 'pending' | 'ok' | 'error'

/** Stud.IP links one account may add; their dates end up in the same subjects and feeds. */
export const MAX_CALENDAR_SOURCES = 4

/** A Stud.IP link as the owner sees it. Never the link itself. */
export interface CalendarSourceView {
  id: string
  host: string
  label: string | null
  status: CalendarSourceStatus
  /** Why the last fetch failed, when it did. */
  error: CalendarFetchError | null
  lastFetchedAt: string | null
  lastSuccessAt: string | null
  createdAt: string
  /** This link's dates. */
  events: CalendarEvent[]
  selection: CalendarSelection
}

export type CalendarFetchError =
  | 'unreachable'
  | 'timeout'
  | 'rejected'
  | 'not_found'
  | 'too_large'
  | 'not_a_calendar'
  | 'empty'

export interface CalendarOverview {
  /** Oldest first; empty until the student adds a link. */
  sources: CalendarSourceView[]
  /** Null without links. */
  display: CalendarDisplay | null
  changes: CalendarChange[]
  feeds: CalendarFeedView[]
  /** Hosts whose calendars can be added, e.g. "studip.uni-hannover.de". */
  allowedHosts: string[]
  /** How often the server fetches each link, in minutes. */
  refreshMinutes: number
  maxSources: number
}

export interface LinkedEvent {
  event: CalendarEvent
  /** The settings of the link the date comes from. */
  settings: CalendarSettings
}

/**
 * The dates of a feed: those of each of its links that the link's choices keep, of the feed's subjects (null: all),
 * with the subjects the student gave their courses.
 * A date in two links (same UID) counts once, with the settings of the first link. Sorted by start.
 */
export function mixedFeedEvents(
  links: readonly { events: readonly CalendarEvent[]; settings: CalendarSettings }[],
  subjects: readonly string[] | null,
): LinkedEvent[] {
  const seen = new Set<string>()
  const mixed: LinkedEvent[] = []
  for (const link of links) {
    for (const event of feedEvents(groupedEvents(link.events, link.settings), link.settings, subjects)) {
      if (seen.has(event.uid)) continue
      seen.add(event.uid)
      mixed.push({ event, settings: link.settings })
    }
  }
  return mixed.sort(
    (a, b) => a.event.start.localeCompare(b.event.start) || a.event.uid.localeCompare(b.event.uid),
  )
}
