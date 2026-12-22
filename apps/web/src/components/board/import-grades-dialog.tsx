import {
  type AttemptEntry,
  attemptEntries,
  fitImportRow,
  type ImportRow,
  mergeImportAttempts,
  type Plan,
  parseGradeImport,
  type ResultEntry,
  setModuleAttempts,
} from '@study-plan/shared'
import { type ChangeEvent, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn.ts'
import { formatGrade } from '../../lib/format.ts'
import { useGuestStore } from '../../store/guest-store.ts'
import { useAnnounce } from '../announcer.tsx'
import { Button } from '../ui/button.tsx'
import { Dialog } from '../ui/dialog.tsx'
import { sharedNames } from './shared-names.ts'

const resultKey = (entry: AttemptEntry) => (entry.kind === 'graded' ? entry.grade : entry.kind)

/** How many of the attempts in `before` have no counterpart with the same result in `after`. */
function countLost(before: readonly AttemptEntry[], after: readonly AttemptEntry[]): number {
  const kept = after.map(resultKey)
  return before.filter((entry) => {
    const index = kept.indexOf(resultKey(entry))
    if (index >= 0) kept.splice(index, 1)
    return index < 0
  }).length
}

export function ImportGradesDialog({
  plan,
  open,
  onOpenChange,
}: {
  plan: Plan
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation(['dialogs', 'common'])
  const store = useGuestStore()
  const announce = useAnnounce()
  const textId = useId()
  const lossId = useId()
  const [text, setText] = useState('')
  const [choices, setChoices] = useState<Record<number, string>>({})
  const [fileFailed, setFileFailed] = useState(false)
  /** Counts up with every change of the text, so a slow file can't replace newer input. */
  const textVersion = useRef(0)

  const modules = useMemo(() => new Map(plan.modules.map((module) => [module.code, module])), [plan.modules])
  const optionLabel = useMemo(() => {
    const shared = sharedNames(plan.modules)
    return (code: string) => {
      const name = modules.get(code)?.name ?? code
      return shared.has(name) ? `${name} (${code})` : name
    }
  }, [plan.modules, modules])
  // One element for all rows: React skips the whole catalogue in every row when only a choice changes.
  const allModules = useMemo(
    () => (
      <optgroup label={t('importGrades.allModules')}>
        {[...plan.modules]
          .sort((a, b) => a.name.localeCompare(b.name, 'de'))
          .map((module) => (
            <option key={module.code} value={module.code}>
              {optionLabel(module.code)}
            </option>
          ))}
      </optgroup>
    ),
    [plan.modules, optionLabel, t],
  )
  const rows = useMemo(() => (text.trim() ? parseGradeImport(text, plan) : []), [text, plan])
  const relevant = rows.filter((row) => row.status !== 'no_result')
  const skipped = rows.length - relevant.length

  const describeResult = (result: ResultEntry | null): string => {
    if (!result) return '–'
    switch (result.kind) {
      case 'graded':
        return formatGrade(result.grade)
      case 'passed':
        return t('importGrades.passed')
      case 'failed':
        return t('importGrades.failed')
      case 'open':
        return '–'
    }
  }

  const moduleCodeFor = (row: ImportRow) => choices[row.line] ?? row.moduleCode ?? ''
  const fittedResult = (row: ImportRow) => {
    const module = modules.get(moduleCodeFor(row))
    return module ? fitImportRow(row, module, plan) : null
  }

  const assignments = relevant.flatMap((row) => {
    const result = fittedResult(row)
    const moduleCode = moduleCodeFor(row)
    return result && moduleCode ? [{ moduleCode, result }] : []
  })
  const merged = mergeImportAttempts(assignments, plan)
  // Imported attempts have no date, so every date entered for a module goes as well.
  const losses = [...merged].flatMap(([code, next]) => {
    const module = modules.get(code)
    if (!module) return []
    const before = attemptEntries(module)
    const attempts = countLost(before, next)
    const dates = before.filter((entry) => entry.date !== undefined).length
    return attempts + dates > 0 ? [{ code, attempts, dates }] : []
  })

  const changeText = (next: string) => {
    textVersion.current++
    setFileFailed(false)
    setChoices({})
    setText(next)
  }
  const reset = () => changeText('')

  const apply = () => {
    store.updatePlan((current) =>
      [...mergeImportAttempts(assignments, current)].reduce(
        (next, [code, attempts]) => setModuleAttempts(next, code, attempts),
        current,
      ),
    )
    announce(t('importGrades.announced', { count: merged.size }))
    reset()
    onOpenChange(false)
  }

  const loadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const version = ++textVersion.current
    setFileFailed(false)
    try {
      const content = await file.text()
      if (version === textVersion.current) changeText(content)
    } catch {
      if (version === textVersion.current) setFileFailed(true)
    }
  }

  return (
    <Dialog
      disablePointerDismissal
      size="lg"
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
      title={t('importGrades.title')}
      description={t('importGrades.description')}
    >
      <div className="space-y-3">
        <div>
          <label htmlFor={textId} className="block text-sm font-medium">
            {t('importGrades.textLabel')}
          </label>
          <textarea
            id={textId}
            rows={5}
            value={text}
            onChange={(event) => changeText(event.target.value)}
            placeholder={t('importGrades.placeholder')}
            className="mt-1 w-full rounded-lg bg-white px-3 py-2 font-mono text-base sm:text-xs ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950 dark:ring-zinc-700"
          />
          <label className="mt-1 inline-flex cursor-pointer items-center gap-2 rounded text-xs text-indigo-700 underline-offset-4 hover:underline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-indigo-500 dark:text-indigo-300">
            {t('importGrades.chooseFile')}
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              onChange={loadFile}
            />
          </label>
          {fileFailed ? (
            <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
              {t('share.genericError')}
            </p>
          ) : null}
        </div>

        {relevant.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-zinc-600 dark:text-zinc-400">
                <tr>
                  <th className="py-1 pr-2 font-medium">{t('importGrades.columns.line')}</th>
                  <th className="py-1 pr-2 font-medium">{t('importGrades.columns.module')}</th>
                  <th className="py-1 pr-2 font-medium">{t('importGrades.columns.result')}</th>
                  <th className="py-1 font-medium">{t('importGrades.columns.status')}</th>
                </tr>
              </thead>
              <tbody>
                {relevant.map((row) => {
                  const fitted = fittedResult(row)
                  const chosen = moduleCodeFor(row)
                  const status = !chosen
                    ? t('importGrades.status.chooseModule')
                    : fitted
                      ? t('importGrades.status.willApply')
                      : t('importGrades.status.doesNotFit')
                  return (
                    <tr key={row.line} className="border-t border-zinc-200 align-top dark:border-zinc-800">
                      <td className="max-w-[14rem] truncate py-1.5 pr-2 font-mono text-xs" title={row.text}>
                        {row.text}
                      </td>
                      <td className="py-1.5 pr-2">
                        <select
                          aria-label={t('importGrades.moduleForLine', { line: row.line })}
                          value={chosen}
                          onChange={(event) =>
                            setChoices((previous) => ({ ...previous, [row.line]: event.target.value }))
                          }
                          className="h-8 w-full max-w-[16rem] rounded-md bg-white px-2 text-base sm:text-sm ring-1 ring-zinc-300 ring-inset dark:bg-zinc-950 dark:ring-zinc-700"
                        >
                          <option value="">{t('importGrades.ignore')}</option>
                          {row.candidates.length > 0 ? (
                            <optgroup label={t('importGrades.matchingModules')}>
                              {row.candidates.map((code) => (
                                <option key={code} value={code}>
                                  {optionLabel(code)}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                          {allModules}
                        </select>
                      </td>
                      <td className="py-1.5 pr-2 tabular-nums">{describeResult(fitted ?? row.result)}</td>
                      <td
                        className={cn(
                          'py-1.5 text-xs',
                          fitted && chosen
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400',
                        )}
                      >
                        {status}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {rows.length > 0 ? (
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            {skipped > 0 ? `${t('importGrades.skipped', { count: skipped })} ` : ''}
            {t('importGrades.attemptsHint')}
          </p>
        ) : null}
        {/* Always present, so screen readers hear the warning when a choice brings it up or changes its modules. */}
        <div id={lossId} role="status" className="text-sm text-amber-800 dark:text-amber-300">
          {losses.length > 0 ? <p>{t('importGrades.overwrites', { count: losses.length })}</p> : null}
          {losses.length > 0 ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {losses.map(({ code, attempts, dates }) => (
                <li key={code} className="break-words hyphens-auto">
                  {optionLabel(code)}:{' '}
                  {[
                    attempts > 0 ? t('importGrades.lostAttempts', { count: attempts }) : null,
                    dates > 0 ? t('importGrades.lostDates', { count: dates }) : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex justify-end gap-2">
          <Button
            onClick={() => {
              reset()
              onOpenChange(false)
            }}
          >
            {t('common:actions.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={merged.size === 0}
            aria-describedby={losses.length > 0 ? lossId : undefined}
            onClick={apply}
          >
            {t('importGrades.apply', { count: merged.size })}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
