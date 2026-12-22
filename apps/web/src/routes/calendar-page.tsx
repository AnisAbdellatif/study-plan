import { Tabs } from '@base-ui/react/tabs'
import {
  type CalendarChange,
  type CalendarDisplay,
  type CalendarFeedView,
  type CalendarFetchError,
  type CalendarOverview,
  type CalendarSelection,
  type CalendarSourceView,
  feedEvents,
  linkSettings,
  selectionOf,
} from '@study-plan/shared'
import { Link, Navigate } from '@tanstack/react-router'
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react'
import {
  type Dispatch,
  type FormEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { formatDateTime, useAccountSync } from '../components/account-sync.tsx'
import { useAnnounce } from '../components/announcer.tsx'
import { createDraft, type Draft, type SaveState } from '../components/calendar/drafts.ts'
import { FeedsSection, type LinkContext } from '../components/calendar/feeds-section.tsx'
import { formatEventStart, formatTime, regroup } from '../components/calendar/format.ts'
import { LinkBadge, linkName } from '../components/calendar/links.tsx'
import { SubjectsSection } from '../components/calendar/subjects-section.tsx'
import { Button } from '../components/ui/button.tsx'
import { ConfirmDialog } from '../components/ui/dialog.tsx'
import { LoadingText } from '../components/ui/spinner.tsx'
import { ApiError, CalendarFetchFailedError, calendarApi } from '../lib/api.ts'

const cardClass = 'space-y-3 rounded-xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800'
const linkClass = 'font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300'
const mutedClass = 'text-sm text-zinc-600 dark:text-zinc-400'
const fieldClass =
  'mt-1 h-10 w-full rounded-lg bg-white px-3 text-base ring-1 sm:text-sm ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950 dark:ring-zinc-700'

const FETCH_ERRORS = new Set<string>([
  'unreachable',
  'timeout',
  'rejected',
  'not_found',
  'too_large',
  'not_a_calendar',
  'empty',
] satisfies CalendarFetchError[])

function Alert({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'warning' }) {
  return (
    <p
      role="alert"
      className={
        tone === 'danger'
          ? 'rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900'
          : 'rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-900'
      }
    >
      {children}
    </p>
  )
}

function RetryAlert({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation('auth')
  return (
    <div className="space-y-2">
      <Alert>{message}</Alert>
      <Button size="sm" onClick={onRetry}>
        {t('account.plan.retry')}
      </Button>
    </div>
  )
}

function Section({
  title,
  headingRef,
  intro,
  children,
  aside,
}: {
  title: string
  headingRef?: RefObject<HTMLHeadingElement | null>
  intro?: string
  children: ReactNode
  aside?: ReactNode
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        {/* Takes the focus when the control that had it is gone. */}
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
          {title}
        </h2>
        {aside}
      </div>
      {intro ? <p className={mutedClass}>{intro}</p> : null}
      {children}
    </section>
  )
}

type OverviewSetter = Dispatch<SetStateAction<CalendarOverview | null>>

const DISPLAY = 'display'

/** The server trims short names. A space just typed has to stay, or the next word would be joined to the last. */
const keepTyped = (stored: CalendarSelection, sent: CalendarSelection): CalendarSelection => ({
  ...stored,
  subjects: Object.fromEntries(
    Object.entries(stored.subjects).map(([name, subject]) => {
      const typed = sent.subjects[name]?.shortName
      return [name, typed?.trim() === subject.shortName ? { ...subject, shortName: typed } : subject]
    }),
  ),
})

/**
 * The display options and each link's choices, kept here and saved shortly after the last change. Each has its own
 * draft, so one that fails to save neither blocks the others nor is hidden by them.
 */
function useCalendarDrafts(
  overview: CalendarOverview,
  initialDisplay: CalendarDisplay,
  setOverview: OverviewSetter,
  isCurrent: () => boolean,
) {
  const [display, setDisplay] = useState(initialDisplay)
  const [selections, setSelections] = useState<Record<string, CalendarSelection>>(() =>
    Object.fromEntries(overview.sources.map((source) => [source.id, source.selection])),
  )
  const [states, setStates] = useState<Record<string, SaveState>>({})

  const [drafts] = useState(() => {
    const checkAccount = () => {
      if (!isCurrent()) throw new Error('The account has changed')
    }
    const selections = new Map<string, Draft<CalendarSelection>>()
    const showState = (key: string, state: SaveState) =>
      setStates((current) => ({ ...current, [key]: state }))
    /** The server moved the subjects of feeds along with their courses. */
    const followSubjects = async () => {
      const { feeds } = await calendarApi.get()
      const subjects = new Map(feeds.map((feed) => [feed.id, feed.subjects]))
      setOverview(
        (current) =>
          current && {
            ...current,
            feeds: current.feeds.map((feed) => {
              const stored = subjects.get(feed.id)
              return stored ? { ...feed, subjects: stored } : feed
            }),
          },
      )
    }
    const selectionDraft = ({ id, selection }: CalendarSourceView) =>
      createDraft(
        selection,
        async (next, base) => {
          checkAccount()
          const stored = await calendarApi.saveSelection(id, next, base)
          // Only the subject counts of the feeds wait for this; the choice itself is saved.
          if (next.courseSubjects !== base.courseSubjects) void followSubjects().catch(() => {})
          return keepTyped(stored, next)
        },
        (value, state) => {
          // The link was removed while this was saved.
          if (!selections.has(id)) return
          setSelections((current) => ({ ...current, [id]: value }))
          showState(id, state)
        },
      )
    for (const source of overview.sources) selections.set(source.id, selectionDraft(source))
    return {
      display: createDraft(
        initialDisplay,
        async (next, base) => {
          checkAccount()
          return calendarApi.saveDisplay(next, base)
        },
        (value, state) => {
          setDisplay(value)
          showState(DISPLAY, state)
        },
      ),
      selections,
      selectionDraft,
    }
  })

  const flush = useCallback(
    () => Promise.all([drafts.display, ...drafts.selections.values()].map((draft) => draft.flush())),
    [drafts],
  )

  // Leaving the page or closing the tab saves what is still waiting instead of dropping it.
  useEffect(() => {
    const close = () => {
      for (const draft of [drafts.display, ...drafts.selections.values()]) draft.flushNow()
    }
    window.addEventListener('pagehide', close)
    return () => {
      // The tab may still be closed before the last save is through.
      void flush().then(() => window.removeEventListener('pagehide', close))
    }
  }, [drafts, flush])

  /** Runs a request that answers with a new overview. Waiting changes are saved first, later ones stay. */
  const load = useCallback(
    async (request: () => Promise<CalendarOverview>, then?: (next: CalendarOverview) => void) => {
      await flush()
      if (!isCurrent()) return
      const since = performance.now()
      const next = await request()
      if (!isCurrent()) return
      if (next.display) drafts.display.accept(next.display, since)
      const gone = new Set(drafts.selections.keys())
      for (const source of next.sources) {
        gone.delete(source.id)
        const known = drafts.selections.get(source.id)
        if (known) known.accept(source.selection, since)
        else {
          drafts.selections.set(source.id, drafts.selectionDraft(source))
          setSelections((current) => ({ ...current, [source.id]: source.selection }))
        }
      }
      for (const id of gone) {
        drafts.selections.delete(id)
        setStates(({ [id]: _, ...others }) => others)
      }
      setOverview(next)
      then?.(next)
    },
    [drafts, flush, setOverview, isCurrent],
  )

  const updateSelection = useCallback(
    (sourceId: string, next: CalendarSelection) => drafts.selections.get(sourceId)?.change(next),
    [drafts],
  )

  const { [DISPLAY]: displayState = 'idle', ...selectionStates } = states
  const all = Object.values(states)
  return {
    display,
    selections,
    updateDisplay: drafts.display.change,
    updateSelection,
    load,
    retry: flush,
    displayFailed: displayState === 'error',
    selectionFailed: Object.values(selectionStates).includes('error'),
    state: (['error', 'saving', 'saved'] as const).find((state) => all.includes(state)) ?? 'idle',
  }
}

export function CalendarPage() {
  const { t } = useTranslation(['common', 'auth'])
  const { user, sessionPending, sessionFailed, retrySession } = useAccountSync()
  const userId = user?.id
  const currentUserId = useRef(userId)
  // Set before the calendar of the previous account is taken down and wants to save what is waiting.
  useLayoutEffect(() => {
    currentUserId.current = userId
  }, [userId])

  if (sessionPending)
    return (
      <PageLayout>
        <LoadingText>{t('common:loading')}</LoadingText>
      </PageLayout>
    )
  if (sessionFailed)
    return (
      <PageLayout>
        <RetryAlert message={t('auth:account.unreachable')} onRetry={retrySession} />
      </PageLayout>
    )
  if (!userId) return <Navigate to="/sign-in" replace />

  return <AccountCalendar key={userId} userId={userId} currentUserId={currentUserId} />
}

/** Everything of one account. Another account gets a new one, so late answers for this one lead nowhere. */
function AccountCalendar({
  userId,
  currentUserId,
}: {
  userId: string
  /** Who is signed in now: requests carry that session, so nothing of another account may be sent any more. */
  currentUserId: RefObject<string | undefined>
}) {
  const { t } = useTranslation(['calendar', 'common'])
  const isCurrent = useCallback(() => currentUserId.current === userId, [currentUserId, userId])
  const [overview, setOverview] = useState<CalendarOverview | null>(null)
  const [loadError, setLoadError] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(() => {
    let active = true
    setLoadError(false)
    calendarApi
      .get()
      .then((loaded) => {
        if (active) setOverview(loaded)
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => load(), [load])

  /** The pressed button goes away with the error. */
  const retry = (action: () => void) => () => {
    action()
    headingRef.current?.focus()
  }

  return (
    <PageLayout headingRef={headingRef}>
      {loadError ? (
        <RetryAlert message={t('loadError')} onRetry={retry(load)} />
      ) : !overview ? (
        <LoadingText>{t('common:loading')}</LoadingText>
      ) : overview.sources.length > 0 && overview.display ? (
        <ConnectedCalendar
          overview={overview}
          initialDisplay={overview.display}
          setOverview={setOverview}
          isCurrent={isCurrent}
          onDisconnected={() => headingRef.current?.focus()}
        />
      ) : (
        <section className={cardClass} aria-label={t('connect.title')}>
          <h2 className="font-semibold">{t('connect.title')}</h2>
          <ConnectForm overview={overview} load={async (request) => setOverview(await request())} />
        </section>
      )}
    </PageLayout>
  )
}

function PageLayout({
  children,
  headingRef,
}: {
  children: ReactNode
  headingRef?: RefObject<HTMLHeadingElement | null>
}) {
  const { t } = useTranslation('calendar')
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div>
        <Link
          to="/"
          className="mb-4 -ml-2 inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('back')}
        </Link>
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold">
          {t('title')}
        </h1>
        <p className={`mt-2 ${mutedClass}`}>{t('intro')}</p>
      </div>
      {children}
    </main>
  )
}

function ConnectForm({
  overview,
  source,
  load,
  onCancel,
}: {
  overview: CalendarOverview
  /** The link being replaced; without it, the form adds one. */
  source?: CalendarSourceView
  /** Runs the request and shows the overview it answers with. */
  load: (request: () => Promise<CalendarOverview>) => Promise<void>
  /** Set for a form that a button opened. */
  onCancel?: () => void
}) {
  const { t } = useTranslation('calendar')
  const inputId = useId()
  const labelId = useId()
  const hintId = useId()
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState(source?.label ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const host = overview.allowedHosts[0] ?? 'studip.example.org'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      const name = label.trim() || undefined
      await load(() =>
        source ? calendarApi.replaceSource(source.id, url, name) : calendarApi.addSource(url, name),
      )
      setUrl('')
      setLabel('')
    } catch (failure) {
      if (failure instanceof CalendarFetchFailedError) {
        const reason = FETCH_ERRORS.has(failure.reason)
          ? (failure.reason as CalendarFetchError)
          : 'unreachable'
        setError(t('connect.errors.fetch_failed', { reason: t(`fetchErrors.${reason}`) }))
      } else if (
        failure instanceof ApiError &&
        (failure.code === 'invalid_url' ||
          failure.code === 'host_not_allowed' ||
          failure.code === 'duplicate' ||
          failure.code === 'source_limit')
      ) {
        setError(
          t(`connect.errors.${failure.code}`, {
            host,
            hosts: overview.allowedHosts.join(', '),
            max: overview.maxSources,
          }),
        )
      } else {
        setError(t('connect.errors.generic'))
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3 text-sm">
      {source ? null : (
        <ol className="list-decimal space-y-1 pl-5">
          <li>{t('connect.step1')}</li>
          <li>{t('connect.step2')}</li>
          <li>{t('connect.step3')}</li>
        </ol>
      )}
      {source ? null : <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('connect.stepNote')}</p>}
      {error ? <Alert>{error}</Alert> : null}
      <div>
        <label htmlFor={inputId} className="block font-medium">
          {t('connect.label')}
        </label>
        <input
          id={inputId}
          type="url"
          inputMode="url"
          required
          // biome-ignore lint/a11y/noAutofocus: the button that opened the form is gone, so the focus moves here.
          autoFocus={onCancel !== undefined}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={hintId}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          className={`${fieldClass} font-mono`}
        />
        <p id={hintId} className="mt-1 text-xs break-all text-zinc-600 dark:text-zinc-400">
          {source ? t('connect.replaceHint') : t('connect.hint', { host })}
        </p>
      </div>
      <div>
        <label htmlFor={labelId} className="block font-medium">
          {t('connect.name')}
        </label>
        <input
          id={labelId}
          type="text"
          maxLength={40}
          placeholder={t('connect.namePlaceholder')}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          className={fieldClass}
        />
      </div>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        <Trans
          t={t}
          i18nKey="connect.privacy"
          components={{ privacy: <Link to="/privacy" hash="calendar" className={linkClass} /> }}
        />
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={pending}>
          {source ? t('connect.replace') : t('connect.submit')}
        </Button>
        {onCancel ? <Button onClick={onCancel}>{t('source.cancelChange')}</Button> : null}
      </div>
    </form>
  )
}

/** The student's Stud.IP links: up to `maxSources`, each with its sync state. */
function SourcesSection({
  overview,
  load,
  onDisconnected,
}: {
  overview: CalendarOverview
  load: (request: () => Promise<CalendarOverview>, then?: (next: CalendarOverview) => void) => Promise<void>
  /** The last link is gone, and this section with it. */
  onDisconnected: () => void
}) {
  const { t } = useTranslation('calendar')
  const announce = useAnnounce()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  /** Whose form was closed last: its button comes back and takes the focus. */
  const [closed, setClosed] = useState<string | 'new' | null>(null)
  const [removing, setRemoving] = useState<CalendarSourceView | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { sources, maxSources } = overview
  const last = sources.length === 1
  const close = (focus: string | 'new') => {
    setEditing(null)
    setClosed(focus)
  }

  const refresh = async () => {
    setRefreshing(true)
    setNotice(null)
    try {
      await load(calendarApi.refresh)
    } catch (failure) {
      setNotice(
        failure instanceof ApiError && failure.status === 429 ? t('source.tooSoon') : t('feeds.error'),
      )
    } finally {
      setRefreshing(false)
    }
  }

  const remove = async (source: CalendarSourceView) => {
    setNotice(null)
    try {
      await load(
        () => calendarApi.removeSource(source.id),
        (next) => {
          announce(t('source.removed', { name: linkName(t, sources, source.id) }))
          // The focused button went with the link.
          requestAnimationFrame(next.sources.length > 0 ? () => headingRef.current?.focus() : onDisconnected)
        },
      )
    } catch {
      setNotice(t('feeds.error'))
    }
  }

  return (
    <Section
      title={t('source.title', { count: sources.length, max: maxSources })}
      headingRef={headingRef}
      intro={t('source.intro', { max: maxSources })}
      aside={
        <Button size="sm" loading={refreshing} onClick={() => void refresh()}>
          <RefreshCw aria-hidden className="size-4" />
          {t('source.refresh')}
        </Button>
      }
    >
      {notice ? (
        <p role="status" className={mutedClass}>
          {notice}
        </p>
      ) : null}
      <ul className="space-y-3">
        {sources.map((source, index) => (
          <li key={source.id} className={cardClass}>
            <div className="min-w-0 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <LinkBadge index={index} />
                <span className="min-w-0 break-words">{linkName(t, sources, source.id)}</span>
              </p>
              <p className="text-zinc-600 dark:text-zinc-400">
                {source.host} · {t('feeds.eventCount', { count: source.events.length })}
              </p>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                {source.lastSuccessAt
                  ? t('source.updated', { time: formatDateTime(source.lastSuccessAt) })
                  : t('source.never')}
              </p>
            </div>
            {source.status === 'error' && source.error ? (
              <Alert tone="warning">{t('source.failed', { reason: t(`fetchErrors.${source.error}`) })}</Alert>
            ) : null}
            {editing === source.id ? (
              <ConnectForm
                overview={overview}
                source={source}
                load={(request) => load(request, () => close(source.id))}
                onCancel={() => close(source.id)}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  autoFocus={closed === source.id}
                  aria-label={t('source.changeLinkFor', { name: linkName(t, sources, source.id) })}
                  onClick={() => setEditing(source.id)}
                >
                  {t('source.changeLink')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-700 dark:text-red-400"
                  aria-label={t('source.removeFor', { name: linkName(t, sources, source.id) })}
                  onClick={() => setRemoving(source)}
                >
                  {t('source.remove')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing === 'new' ? (
        <div className={cardClass}>
          <h3 className="font-semibold">{t('source.addTitle')}</h3>
          <ConnectForm
            overview={overview}
            load={(request) => load(request, (next) => close(next.sources.at(-1)?.id ?? 'new'))}
            onCancel={() => close('new')}
          />
        </div>
      ) : sources.length < maxSources ? (
        <Button autoFocus={closed === 'new'} onClick={() => setEditing('new')}>
          <Plus aria-hidden className="size-4" />
          {t('source.add')}
        </Button>
      ) : (
        <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('source.limit', { max: maxSources })}</p>
      )}
      {overview.refreshMinutes > 0 ? (
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {t('source.every', { minutes: overview.refreshMinutes })}
        </p>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('source.removeTitle', { name: removing ? linkName(t, sources, removing.id) : '' })}
        description={last ? t('source.removeLastBody') : t('source.removeBody')}
        confirmLabel={t('source.removeConfirm')}
        destructive
        onConfirm={() => {
          if (removing) void remove(removing)
        }}
      />
    </Section>
  )
}

function ConnectedCalendar({
  overview,
  initialDisplay,
  setOverview,
  isCurrent,
  onDisconnected,
}: {
  overview: CalendarOverview
  initialDisplay: CalendarDisplay
  setOverview: OverviewSetter
  /** Whether the account this calendar belongs to is still the one signed in. */
  isCurrent: () => boolean
  onDisconnected: () => void
}) {
  const { t } = useTranslation(['calendar', 'common'])
  const drafts = useCalendarDrafts(overview, initialDisplay, setOverview, isCurrent)
  const { display, selections, updateDisplay, updateSelection, state } = drafts
  const subjectsRef = useRef<HTMLHeadingElement>(null)
  const displayRef = useRef<HTMLHeadingElement>(null)
  const alertsId = useId()
  const showKindId = useId()
  const dotsId = useId()
  const context = useMemo(
    () => ({ sources: overview.sources, display, selections }),
    [overview.sources, display, selections],
  )
  // Every feed counts its dates, so a keystroke is shown before the feeds follow.
  const feedsContext = useDeferredValue(context)
  const changeFeeds = useCallback(
    (change: (feeds: CalendarFeedView[]) => CalendarFeedView[]) =>
      setOverview((current) => current && { ...current, feeds: change(current.feeds) }),
    [setOverview],
  )
  const retry = (heading: RefObject<HTMLHeadingElement | null>) => () => {
    void drafts.retry()
    // The pressed button goes away with the error.
    heading.current?.focus()
  }

  const saveStatus =
    state === 'saving' ? t('subjects.saving') : state === 'saved' ? t('subjects.saved') : null

  return (
    <>
      <SourcesSection overview={overview} load={drafts.load} onDisconnected={onDisconnected} />

      <Section title={t('feeds.title')} intro={t('feeds.intro')}>
        <FeedsSection feeds={overview.feeds} context={feedsContext} onFeedsChange={changeFeeds} />
        <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('feeds.secret')}</p>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('feeds.refreshNote')}</p>
      </Section>

      <Section
        title={t('subjects.title')}
        headingRef={subjectsRef}
        intro={overview.sources.length > 1 ? t('subjects.introLinks') : t('subjects.intro')}
        aside={
          saveStatus ? (
            <p role="status" className="text-xs text-zinc-600 dark:text-zinc-400">
              {saveStatus}
            </p>
          ) : null
        }
      >
        {drafts.selectionFailed ? (
          <RetryAlert message={t('subjects.saveError')} onRetry={retry(subjectsRef)} />
        ) : null}
        <SubjectsManager context={context} onChange={updateSelection} />
      </Section>

      <Section title={t('display.title')} headingRef={displayRef}>
        {drafts.displayFailed ? (
          <RetryAlert message={t('subjects.saveError')} onRetry={retry(displayRef)} />
        ) : null}
        <div className={cardClass}>
          <div className="flex items-start gap-2 text-sm">
            <input
              id={showKindId}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-indigo-600"
              checked={display.showKind}
              onChange={(event) => updateDisplay({ ...display, showKind: event.target.checked })}
            />
            <label htmlFor={showKindId}>{t('display.showKind')}</label>
          </div>
          <div className="flex items-start gap-2 text-sm">
            <input
              id={dotsId}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-indigo-600"
              checked={display.colorDots}
              onChange={(event) => updateDisplay({ ...display, colorDots: event.target.checked })}
            />
            <label htmlFor={dotsId}>{t('display.colorDots')}</label>
          </div>
          <fieldset className="space-y-1.5 text-sm">
            <legend className="font-medium">{t('display.cancelled')}</legend>
            {(['mark', 'hide'] as const).map((choice) => (
              <label key={choice} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="cancelled-dates"
                  className="mt-0.5 size-4 shrink-0 accent-indigo-600"
                  checked={display.cancelled === choice}
                  onChange={() => updateDisplay({ ...display, cancelled: choice })}
                />
                {choice === 'mark' ? t('display.cancelledMark') : t('display.cancelledHide')}
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('display.colorNote')}</p>
        </div>
      </Section>

      <Section title={t('alerts.title')}>
        <div className={cardClass}>
          <div className="flex items-start gap-2 text-sm">
            <input
              id={alertsId}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-indigo-600"
              checked={display.changeAlerts}
              onChange={(event) => updateDisplay({ ...display, changeAlerts: event.target.checked })}
            />
            <label htmlFor={alertsId}>{t('alerts.label')}</label>
          </div>
          <h3 className="pt-1 text-sm font-medium">{t('alerts.recent')}</h3>
          {overview.changes.length === 0 ? (
            <p className={mutedClass}>{t('alerts.none')}</p>
          ) : (
            <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
              {overview.changes.slice(0, 12).map((change) => (
                <ChangeRow
                  key={`${change.detectedAt}|${change.uid}|${change.start}|${change.kind}`}
                  change={change}
                  context={context}
                />
              ))}
            </ul>
          )}
        </div>
      </Section>
    </>
  )
}

/**
 * Each link's subjects on their own: a tab per link with how many of its subjects are kept, and the link's subjects,
 * courses and dates below. One link needs no tabs.
 */
function SubjectsManager({
  context,
  onChange,
}: {
  context: LinkContext
  onChange: (sourceId: string, selection: CalendarSelection) => void
}) {
  const { t } = useTranslation('calendar')
  const { sources, display, selections } = context
  const [activeId, setActiveId] = useState(sources[0]?.id)
  const active = sources.find((source) => source.id === activeId) ?? sources[0]
  const selection = active ? selections[active.id] : undefined
  if (!active || !selection) return null
  const settings = linkSettings(display, selection)

  const summary = (source: CalendarSourceView) => {
    const chosen = selections[source.id]
    if (!chosen) return { kept: 0, total: 0 }
    const { subjects } = regroup(source.events, chosen.courseSubjects)
    const excluded = chosen.excludedSubjects
    return { kept: subjects.filter((subject) => !excluded.includes(subject)).length, total: subjects.length }
  }
  const activeSummary = summary(active)
  const keptDates = feedEvents(regroup(active.events, selection.courseSubjects).events, settings, null).length

  const panel = (
    <>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {t('subjects.kept', { kept: activeSummary.kept, total: activeSummary.total })} ·{' '}
        {t('feeds.eventCount', { count: keptDates })}
      </p>
      <SubjectsSection
        key={active.id}
        events={active.events}
        settings={settings}
        onChange={(next) => onChange(active.id, selectionOf(next))}
      />
    </>
  )

  return (
    <div className="space-y-3">
      {sources.length > 1 ? (
        <Tabs.Root value={active.id} onValueChange={(value) => setActiveId(String(value))}>
          <Tabs.List
            activateOnFocus
            aria-label={t('subjects.linkTabs')}
            className="flex gap-1 overflow-x-auto rounded-xl bg-zinc-100 p-1 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
          >
            {sources.map((source, index) => {
              const { kept, total } = summary(source)
              return (
                <Tabs.Tab
                  key={source.id}
                  value={source.id}
                  className="flex min-w-0 shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-white/60 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-indigo-500 motion-reduce:transition-none sm:max-w-[16rem] aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm aria-selected:ring-1 aria-selected:ring-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100 dark:aria-selected:bg-zinc-800 dark:aria-selected:text-zinc-100 dark:aria-selected:ring-zinc-700"
                >
                  <LinkBadge index={index} />
                  <span className="max-w-[10rem] truncate">{linkName(t, sources, source.id)}</span>
                  <span className="text-xs font-normal text-zinc-500 tabular-nums dark:text-zinc-400">
                    {kept}/{total}
                  </span>
                </Tabs.Tab>
              )
            })}
          </Tabs.List>
          <Tabs.Panel
            value={active.id}
            className="mt-3 space-y-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-500"
          >
            {panel}
          </Tabs.Panel>
        </Tabs.Root>
      ) : (
        <div className="space-y-3">{panel}</div>
      )}
    </div>
  )
}

function ChangeRow({ change, context }: { change: CalendarChange; context: LinkContext }) {
  const { t } = useTranslation('calendar')
  const { sources, selections } = context
  const index = sources.findIndex((source) => source.id === change.sourceId)
  const selection = change.sourceId ? selections[change.sourceId] : undefined
  const name = selection?.subjects[change.subject]?.shortName || change.course
  // With the same start only the end moved, so the ends have to be shown.
  const previousEnd = change.previousStart === change.start ? change.previousEnd : undefined
  const until = (end: string) => `${formatEventStart(change.start)}–${formatTime(end)}`
  const detail =
    change.kind === 'moved' && change.previousStart
      ? t('alerts.movedFrom', {
          time: previousEnd ? until(previousEnd) : formatEventStart(change.previousStart),
        })
      : change.kind === 'room'
        ? t('alerts.roomFrom', { from: change.previousLocation || '–', to: change.location || '–' })
        : null
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 py-2">
      {sources.length > 1 && index !== -1 ? (
        <span className="self-center">
          <LinkBadge index={index} />
          <span className="sr-only">{linkName(t, sources, sources[index]?.id ?? '')}</span>
        </span>
      ) : null}
      <span
        className={
          change.kind === 'added' || change.kind === 'restored'
            ? 'rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200'
            : 'rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200'
        }
      >
        {t(`alerts.kinds.${change.kind}`)}
      </span>
      <span className="min-w-0 font-medium break-words">{name}</span>
      <span className="text-zinc-600 tabular-nums dark:text-zinc-400">
        {previousEnd ? until(change.end) : formatEventStart(change.start)}
      </span>
      {detail ? (
        <span className="w-full text-xs break-words text-zinc-600 dark:text-zinc-400">{detail}</span>
      ) : null}
    </li>
  )
}
