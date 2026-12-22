import { type CustomPresetFailure, type CustomPresetResult, describeIssuesForLlm } from '@study-plan/shared'
import { Copy, Upload } from 'lucide-react'
import { type ChangeEvent, type ReactNode, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button.tsx'
import { IssueList, Section, useCopy } from './section.tsx'

const MAX_ISSUES = 30

const ERROR_KEYS = {
  empty: 'errors.empty',
  no_json: 'errors.no_json',
  invalid_json: 'errors.invalid_json',
  invalid_preset: 'errors.invalid_preset',
} as const satisfies Record<CustomPresetFailure['reason'], string>

export interface AnswerPanelProps {
  answer: string
  onAnswerChange: (answer: string) => void
  onCheck: () => void
  result: CustomPresetResult | null
  /** Rendered below the field when the answer is valid, usually the preview. */
  children?: ReactNode
}

/** Step 3: paste or load the LLM answer, check it and report problems back to the LLM. */
export function AnswerPanel({ answer, onAnswerChange, onCheck, result, children }: AnswerPanelProps) {
  const { t } = useTranslation('customPreset')
  const answerId = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState(false)
  // Counts every input, so a slow file read never replaces what came after it.
  const latestInput = useRef(0)

  const changeAnswer = (next: string) => {
    latestInput.current += 1
    setFileError(false)
    onAnswerChange(next)
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    latestInput.current += 1
    const input = latestInput.current
    const text = await file.text().catch(() => null)
    if (input !== latestInput.current) return
    if (text === null) setFileError(true)
    else changeAnswer(text)
  }

  return (
    <Section heading={t('answer.heading')}>
      <div>
        <label htmlFor={answerId} className="block text-sm font-medium">
          {t('answer.label')}
        </label>
        <textarea
          id={answerId}
          value={answer}
          onChange={(event) => changeAnswer(event.target.value)}
          rows={8}
          spellCheck={false}
          className="mt-1 w-full resize-y rounded-lg bg-white p-3 font-mono text-base ring-1 sm:text-xs ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950 dark:ring-zinc-700"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={onCheck}>
          {t('answer.check')}
        </Button>
        <Button onClick={() => fileRef.current?.click()}>
          <Upload aria-hidden className="size-4" />
          {t('answer.loadFile')}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,.txt,.md,application/json,text/plain,text/markdown"
          className="hidden"
          aria-label={t('answer.fileInput')}
          onChange={onFile}
        />
      </div>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('answer.fileHint')}</p>
      {fileError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t('answer.fileError')}
        </p>
      ) : null}
      {result && !result.success ? <FailureReport failure={result} /> : null}
      {result?.success ? children : null}
    </Section>
  )
}

/** What is wrong with an answer or programme file, with a report the student can send back to the LLM. */
export function FailureReport({ failure }: { failure: CustomPresetFailure }) {
  const { t } = useTranslation('customPreset')
  const { ok, copy } = useCopy()
  const reportId = useId()
  return (
    <>
      <div
        role="alert"
        className="space-y-3 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900"
      >
        <p className="font-semibold">{t('errors.title')}</p>
        <p>{t(ERROR_KEYS[failure.reason])}</p>
        {failure.issues.length > 0 ? (
          <IssueList>
            {failure.issues.slice(0, MAX_ISSUES).map((issue, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: issues can repeat and never reorder
              <li key={index}>
                {issue.path ? `${issue.path}: ` : ''}
                {issue.message}
              </li>
            ))}
            {failure.issues.length > MAX_ISSUES ? (
              <li className="list-none font-sans">
                {t('errors.more', { count: failure.issues.length - MAX_ISSUES })}
              </li>
            ) : null}
          </IssueList>
        ) : null}
        {failure.reason !== 'empty' ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void copy(describeIssuesForLlm(failure))}>
                <Copy aria-hidden className="size-4" />
                {t('errors.copyReport')}
              </Button>
              <span role="status">{ok === null ? '' : ok ? t('copied') : t('copyFailed')}</span>
            </div>
            <p className="text-xs">{t('errors.reportHint')}</p>
          </>
        ) : null}
      </div>
      {ok === false ? (
        <div>
          <label htmlFor={reportId} className="block text-sm font-medium">
            {t('errors.report')}
          </label>
          <textarea
            id={reportId}
            value={describeIssuesForLlm(failure)}
            readOnly
            rows={8}
            spellCheck={false}
            onFocus={(event) => event.target.select()}
            className="mt-1 w-full resize-y rounded-lg bg-zinc-50 p-3 font-mono text-base ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 sm:text-xs dark:bg-zinc-950 dark:ring-zinc-700"
          />
        </div>
      ) : null}
    </>
  )
}
