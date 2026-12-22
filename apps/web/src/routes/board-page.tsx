import {
  type AttemptEntry,
  addCustomModule,
  addPlaceholder,
  analyzeWhatIf,
  attemptEntries,
  type CustomModuleInput,
  chooseArea,
  choosePlaceholder,
  createIcs,
  creditRequirements,
  graduationForecast,
  groupableCodes,
  groupModuleCodes,
  insertSemester,
  isPlaceholderId,
  keepFromModuleGroup,
  leaveModuleGroup,
  localIsoDate,
  moveModule,
  moveSemester,
  PLACEHOLDER_PREFIX,
  type Plan,
  PlanError,
  type PlanModule,
  planDeadlines,
  type RecognitionInput,
  removeCustomModule,
  removePlaceholder,
  removeSemester,
  semesterIndexAt,
  setExamDate,
  setModuleAttempts,
  setRecognition,
  setSelfStudy,
  setSemesterKind,
  setTargetGrade,
  summarizePlan,
  unchooseModule,
  upcomingDeadlines,
  updateCustomModule,
  validatePlan,
} from '@study-plan/shared'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ChartNoAxesColumn, LayoutGrid, ListChecks, MessageCircle, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccountButton } from '../components/account-button.tsx'
import { AccountSyncBanner, useAccountSync } from '../components/account-sync.tsx'
import { useAnnounce } from '../components/announcer.tsx'
import { AppHeader } from '../components/app-header.tsx'
import type { BoardActions } from '../components/board/board-actions.ts'
import { CustomModuleDialog, type CustomModuleTarget } from '../components/board/custom-module-dialog.tsx'
import { GradeDialog } from '../components/board/grade-dialog.tsx'
import { keepFocus } from '../components/board/keep-focus.ts'
import { ModuleDetailsDialog } from '../components/board/module-details-dialog.tsx'
import { type PickerTarget, PlaceholderPickerDialog } from '../components/board/placeholder-picker-dialog.tsx'
import { PlanInsights } from '../components/board/plan-insights.tsx'
import { PlanOverview } from '../components/board/plan-overview.tsx'
import { columnTitle, placeholderAreaName, SemesterBoard } from '../components/board/semester-board.tsx'
import { SummaryPanel } from '../components/board/summary-panel.tsx'
import { BrandMark } from '../components/brand-logo.tsx'
import { LanguageMenu } from '../components/language-menu.tsx'
import { SiteFooter } from '../components/site-footer.tsx'
import { StorageNotice } from '../components/storage-notice.tsx'
import { StudyAssistant } from '../components/study-assistant.tsx'
import { ThemeToggle } from '../components/theme-toggle.tsx'
import { Button } from '../components/ui/button.tsx'
import { ConfirmDialog, Dialog } from '../components/ui/dialog.tsx'
import { Spinner } from '../components/ui/spinner.tsx'
import i18n from '../i18n/index.ts'
import { cn } from '../lib/cn.ts'
import { useModuleDropMonitor, useSemesterDropMonitor } from '../lib/dnd.ts'
import { calendarFilename, downloadFile } from '../lib/files.ts'
import { formatGrade, formatLongDate, newId } from '../lib/format.ts'
import { describeIssues } from '../lib/issues.ts'
import { useMediaQuery } from '../lib/use-media-query.ts'
import { usePrinting } from '../lib/use-printing.ts'
import { useStableHandlers } from '../lib/use-stable-handlers.ts'
import { useGuestState, useGuestStore } from '../store/guest-store.ts'
import { LandingPage } from './landing-page.tsx'

/** How far ahead the deadlines card looks. The calendar export always contains every deadline. */
const DEADLINE_HORIZON_DAYS = 120

export const BOARD_VIEW_STORAGE_KEY = 'study-plan:board-view'
const BOARD_VIEWS = ['board', 'overview'] as const
type BoardView = (typeof BOARD_VIEWS)[number]

// Storage can be missing or throw (private mode, blocked site data); the board view is the safe default.
function readBoardView(): BoardView {
  try {
    return window.localStorage.getItem(BOARD_VIEW_STORAGE_KEY) === 'overview' ? 'overview' : 'board'
  } catch {
    return 'board'
  }
}

function storeBoardView(view: BoardView) {
  try {
    window.localStorage.setItem(BOARD_VIEW_STORAGE_KEY, view)
  } catch {
    // The choice then only lasts until the page is reloaded.
  }
}

const MOBILE_TABS = [
  { id: 'plan', icon: LayoutGrid },
  { id: 'status', icon: ChartNoAxesColumn },
  { id: 'hints', icon: ListChecks },
  { id: 'assistant', icon: MessageCircle },
] as const
type MobileTab = (typeof MOBILE_TABS)[number]['id']

/**
 * The plan tab is the default and stays out of the address. An unknown value needs the explicit `undefined`: the
 * router merges this over the raw search, so a missing key would let it through.
 */
export const validateBoardSearch = (search: Record<string, unknown>): { tab?: MobileTab | undefined } => {
  const tab = MOBILE_TABS.find(({ id }) => id === search.tab)?.id
  return { tab: tab === 'plan' ? undefined : tab }
}

export function BoardPage() {
  const { plan } = useGuestState()
  const { state, user } = useAccountSync()
  if (plan) return <Board plan={plan} />
  // The account may hold a plan this browser doesn't have yet, so "you have no plan" would be wrong here.
  if (user && (state.kind === 'loading' || state.kind === 'signed_out' || state.kind === 'error')) {
    return <AccountPlanStatus failed={state.kind === 'error'} />
  }
  // Visitors without a plan get the introduction; creating one starts at /start.
  return <LandingPage />
}

/** One element for loading and failed, so that the heading keeps the focus while another try runs. */
function AccountPlanStatus({ failed }: { failed: boolean }) {
  const { t } = useTranslation(['board', 'auth', 'common', 'landing'])
  const { sync } = useAccountSync()
  const heading = useRef<HTMLHeadingElement>(null)
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 pt-4 sm:px-6 sm:pt-6">
        <BrandMark />
        <div className="flex items-center gap-1 sm:gap-2">
          <LanguageMenu />
          <ThemeToggle />
          <AccountButton />
        </div>
      </header>
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <div role={failed ? 'alert' : 'status'} className="space-y-4">
          <h1
            ref={heading}
            tabIndex={-1}
            className="flex items-center justify-center gap-3 text-xl font-semibold outline-none"
          >
            {failed ? null : <Spinner className="size-5 text-indigo-600 dark:text-indigo-400" />}
            {failed ? t('storage.accountLoadFailed') : t('common:loading')}
          </h1>
          {failed ? (
            <div className="flex flex-wrap items-center justify-center gap-4">
              <Button
                variant="primary"
                onClick={() => {
                  heading.current?.focus()
                  // Not retry(): that saves the browser plan when the account was reached before, and there is none.
                  void sync.resume()
                }}
              >
                {t('auth:sync.banner.retry')}
              </Button>
              <Link
                to="/start"
                className="font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300"
              >
                {t('landing:nav.start')}
              </Link>
            </div>
          ) : null}
        </div>
      </main>
    </>
  )
}

function describeAttempts(entries: readonly AttemptEntry[]): string {
  const latest = entries.at(-1)
  if (!latest) return i18n.t('board:announce.resultRemoved')
  switch (latest.kind) {
    case 'graded':
      return i18n.t('board:announce.graded', { grade: formatGrade(latest.grade) })
    case 'passed':
    case 'failed':
    case 'registered':
    case 'absent':
    case 'withdrawn':
      return i18n.t(`board:announce.${latest.kind}`)
  }
}

/** What saving the result dialog changed; it always submits the results, the exam date and the recognition together. */
function describeResultChange(before: PlanModule, after: PlanModule): string {
  const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
  const entries = attemptEntries(after)
  const changes = [
    ...(differ(attemptEntries(before), entries) ? [describeAttempts(entries)] : []),
    ...(before.examDate === after.examDate
      ? []
      : [
          after.examDate
            ? i18n.t('board:announce.examDateSet', { date: formatLongDate(after.examDate) })
            : i18n.t('board:announce.examDateRemoved'),
        ]),
    ...(differ(before.recognition, after.recognition)
      ? [i18n.t(after.recognition ? 'board:announce.recognitionSaved' : 'board:announce.recognitionRemoved')]
      : []),
  ]
  return changes.length > 0
    ? `${after.name}: ${changes.join(', ')}`
    : i18n.t('board:announce.customUpdated', { name: after.name })
}

/** A fresh placeholder id, known before the plan changes so the picker can open for it. */
const newPlaceholderId = (): string =>
  `${PLACEHOLDER_PREFIX}${newId()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')}`

function Board({ plan }: { plan: Plan }) {
  const { t, i18n: instance } = useTranslation('board')
  const language = instance.resolvedLanguage
  const store = useGuestStore()
  const announce = useAnnounce()
  const [gradingCode, setGradingCode] = useState<string | null>(null)
  const [detailsCode, setDetailsCode] = useState<string | null>(null)
  const [picker, setPicker] = useState<PickerTarget | null>(null)
  const [customTarget, setCustomTarget] = useState<CustomModuleTarget | null>(null)
  const [deleteCode, setDeleteCode] = useState<string | null>(null)
  const [view, setView] = useState<BoardView>(readBoardView)
  // Phones show one part of the page at a time, chosen in the bottom bar; wider screens show everything.
  const { tab: mobileTab = 'plan' } = useSearch({ from: '/' })
  const navigate = useNavigate()
  // One assistant at a time: inline in its tab on phones, in a dialog on wider screens.
  const wide = useMediaQuery('(min-width: 40rem)')
  const [assistantOpen, setAssistantOpen] = useState(false)
  /** Modules picked for grouping, in the order they were picked. */
  const [selection, setSelection] = useState<readonly string[]>([])
  const changeView = (next: BoardView) => {
    setView(next)
    storeBoardView(next)
  }
  const today = localIsoDate(new Date())

  const summary = useMemo(() => summarizePlan(plan), [plan])
  const currentIndex = useMemo(() => semesterIndexAt(plan.startTerm, new Date()), [plan.startTerm])
  // Issue texts are worded in the current language, so they are rebuilt when it changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: language is a deliberate extra dependency
  const issues = useMemo(
    () => describeIssues(plan, validatePlan(plan, { currentSemesterIndex: currentIndex })),
    [plan, language, currentIndex],
  )
  const whatIf = useMemo(() => analyzeWhatIf(plan, plan.targetGrade), [plan])
  const requirements = useMemo(
    () => creditRequirements(plan, { currentSemesterIndex: currentIndex }).filter((item) => !item.passed),
    [plan, currentIndex],
  )
  const forecast = useMemo(
    () => graduationForecast(plan, { currentSemesterIndex: currentIndex }),
    [plan, currentIndex],
  )
  const allDeadlines = useMemo(() => planDeadlines(plan), [plan])
  const upcoming = useMemo(() => upcomingDeadlines(plan, today, DEADLINE_HORIZON_DAYS), [plan, today])

  // A picked module that was since unplanned, or no longer fits the others, quietly drops out of the selection.
  const activeSelection = useMemo(() => {
    const allowed = groupableCodes(plan, selection)
    return selection.filter((code) => allowed.has(code))
  }, [plan, selection])

  useEffect(() => {
    if (selection.length === 0) return
    const cancel = (event: KeyboardEvent) => {
      // The backlog search uses the first Escape to clear itself.
      if (event.key === 'Escape' && !event.defaultPrevented) setSelection([])
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [selection.length])

  const moduleName = useCallback(
    (code: string) => plan.modules.find((m) => m.code === code)?.name ?? code,
    [plan],
  )
  const areaName = useCallback(
    (areaId: string) => plan.areas.find((area) => area.id === areaId)?.name ?? areaId,
    [plan],
  )

  /** One step back: the plan before the last board change. It only applies while that change is still the latest. */
  const [undo, setUndo] = useState<{ before: Plan; after: Plan } | null>(null)
  const canUndo = undo !== null && plan === undo.after
  const undoLast = useCallback(() => {
    if (!undo || store.getState().plan !== undo.after) return
    const { before } = undo
    store.updatePlan(() => before)
    setUndo(null)
    announce(t('announce.undone'))
  }, [undo, store, announce, t])
  // Ctrl/Cmd+Z, unless a text field (its own undo) or a dialog has focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || !canUndo)
        return
      const target = event.target as HTMLElement | null
      if (
        target?.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="alertdialog"]')
      )
        return
      event.preventDefault()
      undoLast()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canUndo, undoLast])

  /** The plan on which the last action failed: the message goes away with the next change. */
  const [failure, setFailure] = useState<{ plan: Plan | null; count: number } | null>(null)

  /** Applies a plan change; an outdated or invalid action is reported instead of breaking the page. */
  const apply = useCallback(
    (update: (current: Plan) => Plan): boolean => {
      const restoreFocus = keepFocus()
      const before = store.getState().plan
      try {
        store.updatePlan(update)
        restoreFocus()
        const after = store.getState().plan
        if (before && after) setUndo({ before, after })
        return true
      } catch (error) {
        if (!(error instanceof PlanError)) throw error
        setFailure((last) => ({ plan: store.getState().plan, count: (last?.count ?? 0) + 1 }))
        return false
      }
    },
    [store],
  )

  const move = useCallback(
    (code: string, targetColumnId: string | null, targetIndex?: number) => {
      if (isPlaceholderId(code)) {
        const area = placeholderAreaName(plan, code) ?? code
        if (!apply((current) => moveModule(current, code, targetColumnId, targetIndex))) return
        announce(
          targetColumnId === null
            ? t('announce.placeholderRemoved', { area })
            : t('announce.placeholderMoved', { area, column: columnTitle(plan, targetColumnId) }),
        )
        return
      }
      if (!apply((current) => moveModule(current, code, targetColumnId, targetIndex))) return
      announce(t('announce.moved', { name: moduleName(code), column: columnTitle(plan, targetColumnId) }))
    },
    [plan, apply, announce, t, moduleName],
  )

  const placeArea = useCallback(
    (areaId: string, semesterId: string, targetIndex?: number) => {
      if (!apply((current) => addPlaceholder(current, areaId, semesterId, targetIndex))) return
      announce(
        t('announce.placeholderAdded', { area: areaName(areaId), column: columnTitle(plan, semesterId) }),
      )
    },
    [plan, apply, announce, t, areaName],
  )

  /** Semester waiting for the delete confirmation; only non-empty semesters ask. */
  const [deleteSemesterId, setDeleteSemesterId] = useState<string | null>(null)

  const deleteSemester = useCallback(
    (semesterId: string) => {
      const title = columnTitle(plan, semesterId)
      if (apply((current) => removeSemester(current, semesterId))) {
        announce(t('announce.semesterDeleted', { column: title }))
      }
    },
    [plan, apply, announce, t],
  )

  // One object for the whole lifetime of the board: cards and columns are memoised and must not re-render just
  // because a handler now sees the newer plan.
  const actions = useStableHandlers<BoardActions>({
    onMove: move,
    onGrade: setGradingCode,
    onDetails: setDetailsCode,
    onPlaceArea: placeArea,
    onBrowseArea: (areaId) => setPicker({ mode: 'browse', areaId }),
    onChooseArea: (choiceId, areaId) => {
      const choice = plan.areaChoices?.find((item) => item.id === choiceId)
      if (!choice || !apply((current) => chooseArea(current, choiceId, areaId))) return
      announce(
        areaId === null
          ? t('announce.areaPickCleared', { choice: choice.name })
          : t('announce.areaPicked', { area: areaName(areaId), choice: choice.name }),
      )
    },
    onChoose: (placeholderId) => setPicker({ mode: 'choose', placeholderId }),
    onRemovePlaceholder: (placeholderId) => {
      const area = placeholderAreaName(plan, placeholderId) ?? placeholderId
      if (apply((current) => removePlaceholder(current, placeholderId)))
        announce(t('announce.placeholderRemoved', { area }))
    },
    onUnchoose: (code) => {
      if (apply((current) => unchooseModule(current, code)))
        announce(t('announce.unchosen', { name: moduleName(code) }))
    },
    onChooseOther: (code) => {
      const id = newPlaceholderId()
      if (!apply((current) => unchooseModule(current, code, id.slice(PLACEHOLDER_PREFIX.length)))) return
      announce(t('announce.unchosen', { name: moduleName(code) }))
      setPicker({ mode: 'choose', placeholderId: id })
    },
    onToggleSelfStudy: (code) => {
      const module = plan.modules.find((item) => item.code === code)
      if (!module) return
      const selfStudy = module.selfStudy !== true
      if (apply((current) => setSelfStudy(current, code, selfStudy)))
        announce(t(selfStudy ? 'announce.selfStudyOn' : 'announce.selfStudyOff', { name: module.name }))
    },
    onToggleSelect: (code) =>
      setSelection((current) =>
        current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
      ),
    onLeaveGroup: (code) => {
      if (apply((current) => leaveModuleGroup(current, code)))
        announce(t('announce.groupLeft', { name: moduleName(code) }))
    },
    onKeepFromGroup: (code) => {
      if (apply((current) => keepFromModuleGroup(current, code)))
        announce(t('announce.groupKept', { name: moduleName(code) }))
    },
    onAddCustom: () => setCustomTarget({ mode: 'create' }),
    onEditCustom: (code) => setCustomTarget({ mode: 'edit', code }),
    onDeleteCustom: setDeleteCode,
    onInsertSemester: (index) => {
      if (apply((current) => insertSemester(current, index))) {
        announce(t('announce.semesterInserted', { number: index + 1 }))
      }
    },
    onMoveSemester: (semesterId, toIndex) => {
      if (apply((current) => moveSemester(current, semesterId, toIndex))) {
        announce(t('announce.semesterMoved', { number: toIndex + 1 }))
      }
    },
    onDeleteSemester: (semesterId) => {
      const semester = plan.semesters.find((candidate) => candidate.id === semesterId)
      if (!semester) return
      if (semester.moduleCodes.length > 0) setDeleteSemesterId(semesterId)
      else deleteSemester(semesterId)
    },
    onSetSemesterKind: (semesterId, kind) => {
      if (apply((current) => setSemesterKind(current, semesterId, kind))) {
        announce(
          t('semesterMenu.kindChanged', {
            column: columnTitle(plan, semesterId),
            kind: t(`semesterMenu.kinds.${kind}`),
          }),
        )
      }
    },
  })
  useModuleDropMonitor(actions.onMove, actions.onPlaceArea)
  useSemesterDropMonitor(actions.onMoveSemester)
  const printing = usePrinting()
  const semesterToDelete = plan.semesters.find((semester) => semester.id === deleteSemesterId) ?? null

  const choose = (placeholderId: string, code: string) => {
    const area = placeholderAreaName(plan, placeholderId) ?? placeholderId
    if (!apply((current) => choosePlaceholder(current, placeholderId, code))) return
    setPicker(null)
    announce(t('announce.chosen', { name: moduleName(code), area }))
  }

  /** Throws a `PlanError` for invalid input, which the dialog shows. */
  const saveCustomModule = (target: CustomModuleTarget, input: CustomModuleInput) => {
    // Validating against the rendered plan first lets the error reach the dialog before anything is stored.
    if (target.mode === 'create') {
      addCustomModule(plan, input)
      store.updatePlan((current) => addCustomModule(current, input).plan)
    } else {
      updateCustomModule(plan, target.code, input)
      store.updatePlan((current) => updateCustomModule(current, target.code, input))
    }
    setCustomTarget(null)
    const name = input.name.trim()
    announce(t(target.mode === 'create' ? 'announce.customAdded' : 'announce.customUpdated', { name }))
  }

  const deleteCustomModule = (code: string) => {
    const name = moduleName(code)
    if (apply((current) => removeCustomModule(current, code))) announce(t('announce.customDeleted', { name }))
  }

  const saveResult = (
    code: string,
    entries: AttemptEntry[],
    examDate: string | null,
    recognition: RecognitionInput | null,
  ) => {
    const before = plan.modules.find((module) => module.code === code)
    const saved = apply((current) =>
      setRecognition(
        setExamDate(setModuleAttempts(current, code, entries), code, examDate),
        code,
        recognition,
      ),
    )
    if (!saved) return
    setGradingCode(null)
    const after = store.getState().plan?.modules.find((module) => module.code === code)
    if (before && after) announce(describeResultChange(before, after))
  }

  const changeTarget = (grade: number | null) => {
    store.updatePlan((current) => setTargetGrade(current, grade))
  }

  const exportCalendar = () => {
    const content = createIcs(allDeadlines, {
      calendarName: t('deadlines.calendarName', { name: plan.name }),
      now: new Date(),
      summarize: (event) =>
        event.kind === 'exam'
          ? t('deadlines.calendarExam', { module: event.moduleName })
          : t('deadlines.calendarWithdrawal', { module: event.moduleName }),
    })
    downloadFile(calendarFilename(plan), content, 'text/calendar')
  }

  return (
    // On phones main fills the screen, so the bottom bar sits at the bottom edge even on short pages. The legal links
    // live inside main there (above the bar), so nothing below main can push the bar up.
    <main className="mx-auto max-w-[240rem] space-y-4 px-4 pt-5 max-sm:flex max-sm:min-h-dvh max-sm:flex-col sm:px-6 sm:pb-5">
      <AppHeader plan={plan} />
      <div className="space-y-4 empty:hidden print:hidden">
        <StorageNotice plan={plan} />
        <AccountSyncBanner />
      </div>
      <div className={mobileTab === 'status' ? undefined : 'max-sm:hidden print:block!'}>
        <SummaryPanel plan={plan} summary={summary} />
      </div>
      <div className={cn('print:hidden', mobileTab !== 'hints' && 'max-sm:hidden')}>
        <PlanInsights
          plan={plan}
          hints={issues.list}
          forecast={forecast}
          whatIf={whatIf}
          requirements={requirements}
          today={today}
          upcoming={upcoming}
          canExportCalendar={allDeadlines.length > 0}
          onTargetChange={changeTarget}
          onExportCalendar={exportCalendar}
        />
      </div>
      <div className={cn('space-y-4', mobileTab !== 'plan' && 'max-sm:hidden print:block!')}>
        {/* Native radios give arrow-key navigation and the checked state for free; the label is the visible segment. */}
        <fieldset className="print:hidden">
          <legend className="sr-only">{t('view.label')}</legend>
          <div className="inline-flex rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
            {BOARD_VIEWS.map((option) => (
              <label
                key={option}
                className={
                  view === option
                    ? 'flex h-8 cursor-pointer items-center rounded-md bg-white px-3 text-sm font-medium text-zinc-900 shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-indigo-500 dark:bg-zinc-800 dark:text-zinc-100'
                    : 'flex h-8 cursor-pointer items-center rounded-md px-3 text-sm font-medium text-zinc-600 hover:text-zinc-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-indigo-500 dark:text-zinc-400 dark:hover:text-zinc-100'
                }
              >
                <input
                  type="radio"
                  name="board-view"
                  value={option}
                  checked={view === option}
                  onChange={() => changeView(option)}
                  className="sr-only"
                />
                {t(`view.${option}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {view === 'board' && (
          <div className="print:hidden">
            <SemesterBoard
              plan={plan}
              summary={summary}
              currentIndex={currentIndex}
              actions={actions}
              notesByCode={issues.byModule}
              selection={activeSelection}
            />
          </div>
        )}
        {/* Printing always gives the overview. On the board it only mounts for printing, so edits don't rebuild it. */}
        {view === 'overview' || printing ? (
          <div className={view === 'overview' ? undefined : 'hidden print:block'}>
            <PlanOverview plan={plan} summary={summary} />
          </div>
        ) : null}
      </div>
      {!wide && mobileTab === 'assistant' ? (
        <section aria-label={t('assistant.title')}>
          <StudyAssistant onOpenModule={setDetailsCode} layout="page" />
        </section>
      ) : null}
      <div className="mt-auto sm:hidden print:hidden">
        <SiteFooter placement="board" />
      </div>
      <nav
        aria-label={t('mobileNav.label')}
        // Sticky inside main: it stays at the bottom of the screen and never covers the legal links.
        className="sticky bottom-0 z-30 -mx-4 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden print:hidden dark:border-zinc-800 dark:bg-zinc-900/95"
      >
        <div className="grid grid-cols-4">
          {MOBILE_TABS.map(({ id, icon: Icon }) => {
            const active = mobileTab === id
            const warnings =
              id === 'hints' ? issues.list.filter((issue) => issue.severity !== 'info').length : 0
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                // The count joins the name ("Hinweise, 7 Warnungen") rather than being extra text on the page.
                aria-label={
                  warnings > 0
                    ? `${t(`mobileNav.${id}`)}, ${t('mobileNav.warnings', { count: warnings })}`
                    : undefined
                }
                onClick={() => {
                  void navigate({ to: '/', search: id === 'plan' ? {} : { tab: id }, replace: true })
                  window.scrollTo({ top: 0 })
                }}
                className={cn(
                  'relative flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium',
                  active ? 'text-indigo-700 dark:text-indigo-300' : 'text-zinc-600 dark:text-zinc-400',
                )}
              >
                <Icon aria-hidden className="size-5" />
                {t(`mobileNav.${id}`)}
                {warnings > 0 ? (
                  <span className="absolute top-1.5 left-[calc(50%+0.5rem)] min-w-5 rounded-full bg-amber-500 px-1.5 text-[11px] leading-5 font-semibold text-amber-950">
                    <span aria-hidden>{warnings}</span>
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </nav>
      <ConfirmDialog
        open={semesterToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteSemesterId(null)
        }}
        title={
          semesterToDelete
            ? t('semesterMenu.deleteTitle', { column: columnTitle(plan, semesterToDelete.id) })
            : ''
        }
        description={t('semesterMenu.deleteDescription', {
          count: semesterToDelete?.moduleCodes.length ?? 0,
        })}
        confirmLabel={t('semesterMenu.deleteConfirm')}
        destructive
        onConfirm={() => {
          if (semesterToDelete) deleteSemester(semesterToDelete.id)
          setDeleteSemesterId(null)
        }}
      />
      <GradeDialog
        module={plan.modules.find((m) => m.code === gradingCode) ?? null}
        plan={plan}
        onSave={saveResult}
        onClose={() => setGradingCode(null)}
      />
      {/* Always mounted: open dialogs hide the rest of the page from screen readers, but not live regions. */}
      <div
        aria-live="assertive"
        className="pointer-events-none fixed inset-x-4 top-4 z-60 mx-auto max-w-md print:hidden"
      >
        {failure !== null && failure.plan === plan ? (
          <p
            key={failure.count}
            role="alert"
            className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900 shadow-lg ring-1 ring-red-200 dark:bg-red-950 dark:text-red-100 dark:ring-red-900"
          >
            {t('announce.actionFailed')}
          </p>
        ) : null}
      </div>
      {/* One stack, so undo and the selection never cover each other. It floats above the phone navigation and the
          assistant button, and makes room for the question box in the assistant's tab. */}
      <div
        className={cn(
          'pointer-events-none fixed inset-x-4 bottom-24 z-40 flex flex-col items-start gap-2 *:pointer-events-auto sm:inset-x-6 sm:bottom-20 sm:items-end print:hidden',
          mobileTab === 'assistant' && 'max-sm:hidden',
        )}
      >
        {canUndo ? (
          <Button variant="secondary" className="shadow-lg" onClick={undoLast}>
            <Undo2 aria-hidden className="size-4" />
            {t('undo.button')}
          </Button>
        ) : null}
        {activeSelection.length > 0 ? (
          // Esc cancels as well.
          <section
            aria-label={t('selection.label')}
            className="mx-auto flex w-full max-w-md flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-lg ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
          >
            {/* Phones give the text its own row and the buttons the next; wider screens keep one row. */}
            <p className="min-w-0 basis-full text-sm sm:basis-0 sm:flex-1" role="status">
              <span className="font-medium">{t('selection.count', { count: activeSelection.length })}</span>
              <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                {activeSelection.length < 2 ? t('selection.hintMore') : t('selection.hint')}
              </span>
            </p>
            <Button size="sm" className="ml-auto sm:ml-0" onClick={() => setSelection([])}>
              {t('selection.cancel')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={activeSelection.length < 2}
              onClick={() => {
                const count = activeSelection.length
                if (apply((current) => groupModuleCodes(current, activeSelection))) {
                  announce(t('announce.grouped', { count }))
                  setSelection([])
                }
              }}
            >
              {t('selection.group')}
            </Button>
          </section>
        ) : null}
      </div>
      {wide ? (
        <Button
          variant="primary"
          className="fixed right-6 bottom-6 z-30 rounded-full shadow-lg print:hidden"
          onClick={() => setAssistantOpen(true)}
        >
          <MessageCircle aria-hidden className="size-4" />
          {t('assistant.title')}
        </Button>
      ) : null}
      <Dialog
        open={wide && assistantOpen}
        onOpenChange={setAssistantOpen}
        title={t('assistant.title')}
        size="lg"
        fill
      >
        <StudyAssistant onOpenModule={setDetailsCode} className="min-h-0 flex-1" showTitle={false} />
      </Dialog>
      <ModuleDetailsDialog
        module={plan.modules.find((m) => m.code === detailsCode) ?? null}
        plan={plan}
        onClose={() => setDetailsCode(null)}
      />
      <PlaceholderPickerDialog
        plan={plan}
        summary={summary}
        target={picker}
        onChoose={choose}
        onClose={() => setPicker(null)}
      />
      <CustomModuleDialog
        plan={plan}
        target={customTarget}
        onSave={saveCustomModule}
        onClose={() => setCustomTarget(null)}
      />
      <ConfirmDialog
        open={deleteCode !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteCode(null)
        }}
        title={t('customModule.deleteTitle', { name: deleteCode ? moduleName(deleteCode) : '' })}
        description={t('customModule.deleteDescription')}
        confirmLabel={t('customModule.deleteConfirm')}
        destructive
        onConfirm={() => {
          if (deleteCode) deleteCustomModule(deleteCode)
        }}
      />
    </main>
  )
}
