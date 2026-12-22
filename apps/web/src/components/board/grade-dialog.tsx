import {
  type AttemptEntry,
  attemptEntries,
  attemptStatus,
  findModule,
  type GradeRules,
  type Plan,
  type PlanModule,
  type Recognition,
  type RecognitionInput,
  setModuleAttempts,
} from '@study-plan/shared'
import { Plus, X } from 'lucide-react'
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatCredits, formatGrade } from '../../lib/format.ts'
import { Button } from '../ui/button.tsx'
import { Dialog } from '../ui/dialog.tsx'

const encode = (entry: AttemptEntry): string =>
  entry.kind === 'graded' ? `grade:${entry.grade}` : entry.kind

const KINDS = ['passed', 'failed', 'registered', 'absent', 'withdrawn'] as const

function decode(value: string, date: string | undefined): AttemptEntry | null {
  const extra = date ? { date } : {}
  if (value.startsWith('grade:'))
    return { kind: 'graded', grade: Number(value.slice('grade:'.length)), ...extra }
  const kind = KINDS.find((candidate) => candidate === value)
  return kind ? { kind, ...extra } : null
}

function GradeOption({ grade, passThreshold }: { grade: number; passThreshold: number }) {
  const { t } = useTranslation(['dialogs', 'common'])
  return (
    <option value={`grade:${grade}`}>
      {formatGrade(grade)}
      {grade > passThreshold ? ` ${t('grade.failedSuffix')}` : ''}
    </option>
  )
}

/** Standard exam grade steps first; composite module grades (e.g. 1,2 from weighted parts) in their own group. */
function GradeOptions({ rules }: { rules: GradeRules }) {
  const { t } = useTranslation(['dialogs', 'common'])
  const option = (grade: number) => (
    <GradeOption key={grade} grade={grade} passThreshold={rules.passThreshold} />
  )
  const standard = rules.standardGrades
  if (!standard?.length) return <>{rules.allowedValues.map(option)}</>
  const composite = rules.allowedValues.filter((grade) => !standard.includes(grade))
  return (
    <>
      <optgroup label={t('grade.standardGrades')}>{standard.map(option)}</optgroup>
      {composite.length > 0 ? (
        <optgroup label={t('grade.compositeGrades')}>{composite.map(option)}</optgroup>
      ) : null}
    </>
  )
}

/**
 * A stored result the normal options lack: one whose grade could not be decrypted, or a grade from before a change of
 * the grade scale. Only the attempt that has it offers it.
 */
function StoredOption({ value, rules }: { value: string; rules: GradeRules }) {
  const { t } = useTranslation(['dialogs', 'common'])
  if (value === 'passed' || value === 'failed') return <option value={value}>{t(`grade.${value}`)}</option>
  if (!value.startsWith('grade:')) return null
  const grade = Number(value.slice('grade:'.length))
  return rules.allowedValues.includes(grade) ? null : (
    <GradeOption grade={grade} passThreshold={rules.passThreshold} />
  )
}

interface Row {
  key: number
  value: string
  /** The value the attempt had when the dialog opened. */
  stored?: string
  /** Kept from an existing attempt; the dialog does not edit it. */
  date?: string
}

const inputClass =
  'h-10 w-full rounded-lg bg-white px-3 text-base sm:text-sm ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950 dark:ring-zinc-700'

function AttemptSummary({
  module,
  plan,
  entries,
}: {
  module: PlanModule
  plan: Plan
  entries: AttemptEntry[]
}) {
  const { t } = useTranslation(['dialogs', 'common'])
  const status = useMemo(() => {
    const next = setModuleAttempts(plan, module.code, entries)
    return attemptStatus(findModule(next, module.code), next)
  }, [plan, module.code, entries])

  const lines: { text: string; warning: boolean }[] = []
  if (status.maxAttempts !== null && !status.passed) {
    if (status.exhausted) {
      lines.push({ text: t('attempts.exhausted', { count: status.maxAttempts }), warning: true })
    } else {
      const used = t('attempts.used', { used: status.used, count: status.maxAttempts })
      const supplementary = plan.preset.supplementaryExamOnLastAttempt
        ? ` ${
            module.grading === 'graded'
              ? t('attempts.supplementaryGraded', { grade: formatGrade(4) })
              : t('attempts.supplementaryPassFail')
          }`
        : ''
      lines.push(
        status.lastAttempt
          ? { text: `${t('attempts.lastAttempt', { used })}${supplementary}`, warning: true }
          : { text: used, warning: false },
      )
    }
  }
  if (status.retakenAfterPass) {
    lines.push({
      text: t('attempts.retakenAfterPass'),
      warning: true,
    })
  }
  if (lines.length === 0) return null
  return (
    <div className="mt-3 space-y-1 text-sm" data-testid="attempt-summary">
      {lines.map((line) => (
        <p
          key={line.text}
          className={line.warning ? 'text-amber-800 dark:text-amber-300' : 'text-zinc-600 dark:text-zinc-400'}
        >
          {line.text}
        </p>
      ))}
    </div>
  )
}

const RECOGNITION_STATUSES = [
  'planned',
  'requested',
  'approved',
  'rejected',
] as const satisfies readonly Recognition['status'][]

const textareaClass =
  'min-h-16 w-full rounded-lg bg-white px-3 py-2 text-base sm:text-sm ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950 dark:ring-zinc-700'

interface GradeFormProps {
  module: PlanModule
  plan: Plan
  onSave: (entries: AttemptEntry[], examDate: string | null, recognition: RecognitionInput | null) => void
  onCancel: () => void
}

function GradeForm({ module, plan, onSave, onCancel }: GradeFormProps) {
  const { t } = useTranslation(['dialogs', 'common'])
  const baseId = useId()
  const dateId = useId()
  const [rows, setRows] = useState<Row[]>(() => {
    const existing = attemptEntries(module)
    return existing.length > 0
      ? existing.map((entry, index) => {
          const value = encode(entry)
          return { key: index, value, stored: value, date: entry.date }
        })
      : [{ key: 0, value: 'open' }]
  })
  const [examDate, setExamDate] = useState(module.examDate ?? '')
  const recognitionIds = {
    status: useId(),
    institution: useId(),
    title: useId(),
    credits: useId(),
    note: useId(),
  }
  const [recognizing, setRecognizing] = useState(module.recognition !== undefined)
  const [recognition, setRecognition] = useState({
    status: module.recognition?.status ?? 'requested',
    institution: module.recognition?.institution ?? '',
    originalTitle: module.recognition?.originalTitle ?? '',
    originalCredits:
      module.recognition?.originalCredits === undefined ? '' : String(module.recognition.originalCredits),
    note: module.recognition?.note ?? '',
  })
  const changeRecognition = (field: keyof typeof recognition, value: string) =>
    setRecognition((current) => ({ ...current, [field]: value }))
  const entries = useMemo(() => rows.flatMap((row) => decode(row.value, row.date) ?? []), [rows])
  const graded = module.grading === 'graded'
  const base = graded ? t('grade.grade') : t('grade.result')
  // Custom modules have internal codes only.
  const showCode = (plan.preset.codesAreOfficial ?? true) && !module.custom

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSave(
      entries,
      examDate === '' ? null : examDate,
      recognizing
        ? {
            status: recognition.status,
            institution: recognition.institution,
            originalTitle: recognition.originalTitle,
            originalCredits:
              recognition.originalCredits === '' ? undefined : Number(recognition.originalCredits),
            note: recognition.note,
          }
        : null,
    )
  }

  const update = (key: number, value: string) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, value } : row)))
  const addRow = () =>
    setRows((current) => [...current, { key: Math.max(...current.map((row) => row.key)) + 1, value: 'open' }])
  const removeRow = (key: number) => setRows((current) => current.filter((row) => row.key !== key))

  return (
    <form onSubmit={submit}>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {showCode ? `${module.code} · ` : ''}
        {formatCredits(module.credits)} {plan.preset.creditLabel}
        {module.countsTowardAverage ? '' : ` · ${t('grade.notCounted')}`}
      </p>
      <ol className="mt-4 space-y-3">
        {rows.map((row, index) => {
          const id = `${baseId}-${row.key}`
          const label =
            rows.length === 1
              ? base
              : t(graded ? 'grade.gradeInAttempt' : 'grade.resultInAttempt', { number: index + 1 })
          return (
            <li key={row.key}>
              <label htmlFor={id} className="block text-sm font-medium">
                {label}
              </label>
              <div className="mt-1 flex gap-2">
                <select
                  id={id}
                  value={row.value}
                  onChange={(event) => update(row.key, event.target.value)}
                  className={inputClass}
                >
                  <option value="open">{t('grade.open')}</option>
                  {graded ? (
                    <>
                      {row.stored ? <StoredOption value={row.stored} rules={plan.rules} /> : null}
                      <GradeOptions rules={plan.rules} />
                    </>
                  ) : (
                    <>
                      <option value="passed">{t('grade.passed')}</option>
                      <option value="failed">{t('grade.failed')}</option>
                    </>
                  )}
                  <optgroup label={t('grade.withoutResult')}>
                    <option value="registered">{t('grade.registered')}</option>
                    <option value="absent">{t('grade.absent')}</option>
                    <option value="withdrawn">{t('grade.withdrawn')}</option>
                  </optgroup>
                </select>
                {rows.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 self-center"
                    aria-label={t('grade.removeAttempt', { number: index + 1 })}
                    onClick={() => removeRow(row.key)}
                  >
                    <X aria-hidden className="size-4" />
                  </Button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
      <Button
        size="sm"
        variant="ghost"
        className="mt-2 -ml-2"
        disabled={rows.at(-1)?.value === 'open'}
        onClick={addRow}
      >
        <Plus aria-hidden className="size-4" />
        {t('grade.addAttempt')}
      </Button>
      <AttemptSummary module={module} plan={plan} entries={entries} />
      <label htmlFor={dateId} className="mt-4 block text-sm font-medium">
        {t('grade.examDate')}{' '}
        <span className="font-normal text-zinc-500 dark:text-zinc-400">{t('grade.optional')}</span>
      </label>
      <input
        id={dateId}
        type="date"
        value={examDate}
        onChange={(event) => setExamDate(event.target.value)}
        className={inputClass}
      />
      <fieldset className="mt-4 space-y-3 rounded-lg p-3 ring-1 ring-zinc-200 dark:ring-zinc-800">
        <legend className="px-1 text-sm font-medium">{t('grade.recognition')}</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={recognizing}
            onChange={(event) => setRecognizing(event.target.checked)}
            className="mt-0.5 size-4 accent-indigo-600"
          />
          <span>{t('grade.recognitionToggle')}</span>
        </label>
        {recognizing ? (
          <>
            <div>
              <label htmlFor={recognitionIds.status} className="block text-sm font-medium">
                {t('grade.recognitionStatus')}
              </label>
              <select
                id={recognitionIds.status}
                value={recognition.status}
                onChange={(event) => changeRecognition('status', event.target.value)}
                className={`${inputClass} mt-1`}
              >
                {RECOGNITION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`grade.recognitionStatuses.${status}`)}
                  </option>
                ))}
              </select>
              {recognition.status === 'approved' ? (
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                  {t('grade.recognitionApprovedHint')}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor={recognitionIds.institution} className="block text-sm font-medium">
                {t('grade.recognitionInstitution')}{' '}
                <span className="font-normal text-zinc-500 dark:text-zinc-400">{t('grade.optional')}</span>
              </label>
              <input
                id={recognitionIds.institution}
                value={recognition.institution}
                maxLength={200}
                onChange={(event) => changeRecognition('institution', event.target.value)}
                className={`${inputClass} mt-1`}
              />
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <div>
                <label htmlFor={recognitionIds.title} className="block text-sm font-medium">
                  {t('grade.recognitionOriginalTitle')}{' '}
                  <span className="font-normal text-zinc-500 dark:text-zinc-400">{t('grade.optional')}</span>
                </label>
                <input
                  id={recognitionIds.title}
                  value={recognition.originalTitle}
                  maxLength={200}
                  onChange={(event) => changeRecognition('originalTitle', event.target.value)}
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div>
                <label htmlFor={recognitionIds.credits} className="block text-sm font-medium">
                  {t('grade.recognitionOriginalCredits')}
                </label>
                <input
                  id={recognitionIds.credits}
                  type="number"
                  inputMode="decimal"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={recognition.originalCredits}
                  onChange={(event) => changeRecognition('originalCredits', event.target.value)}
                  className={`${inputClass} mt-1 tabular-nums`}
                />
              </div>
            </div>
            <div>
              <label htmlFor={recognitionIds.note} className="block text-sm font-medium">
                {t('grade.recognitionNote')}{' '}
                <span className="font-normal text-zinc-500 dark:text-zinc-400">{t('grade.optional')}</span>
              </label>
              <textarea
                id={recognitionIds.note}
                rows={2}
                maxLength={1000}
                value={recognition.note}
                onChange={(event) => changeRecognition('note', event.target.value)}
                className={`${textareaClass} mt-1`}
              />
            </div>
          </>
        ) : null}
      </fieldset>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="primary" type="submit">
          {t('common:actions.save')}
        </Button>
      </div>
    </form>
  )
}

export interface GradeDialogProps {
  module: PlanModule | null
  plan: Plan
  onSave: (
    code: string,
    entries: AttemptEntry[],
    examDate: string | null,
    recognition: RecognitionInput | null,
  ) => void
  onClose: () => void
}

export function GradeDialog({ module, plan, onSave, onClose }: GradeDialogProps) {
  // Another tab can replace the plan underneath the open dialog; its input must not end up in the other plan.
  const planId = useRef(plan.id)
  useEffect(() => {
    if (planId.current === plan.id) return
    planId.current = plan.id
    onClose()
  }, [plan.id, onClose])
  return (
    <Dialog
      disablePointerDismissal
      open={module !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={module ? module.name : ''}
    >
      {module ? (
        <GradeForm
          key={`${plan.id}:${module.code}`}
          module={module}
          plan={plan}
          onCancel={onClose}
          onSave={(entries, examDate, recognition) => onSave(module.code, entries, examDate, recognition)}
        />
      ) : null}
    </Dialog>
  )
}
