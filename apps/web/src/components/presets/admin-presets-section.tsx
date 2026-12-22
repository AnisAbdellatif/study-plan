import { FilePlus2 } from 'lucide-react'
import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { currentIntlLocale } from '../../i18n/index.ts'
import { ApiError, adminApi, InvalidPresetError, type PresetSummary, presetApi } from '../../lib/api.ts'
import { IssueList } from '../programme-extraction/section.tsx'
import { Button } from '../ui/button.tsx'
import { ConfirmDialog } from '../ui/dialog.tsx'
import { LoadingText } from '../ui/spinner.tsx'
import { presetLabel, presetTitle } from './preset-search.ts'

const cardClass = 'rounded-xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800'
const MAX_ISSUES = 20

type Outcome =
  | { tone: 'ok'; text: string }
  | { tone: 'error'; text: string; issues?: InvalidPresetError['issues'] }

const formatDateTime = (value: string) =>
  new Intl.DateTimeFormat(currentIntlLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  )

function OutcomeMessage({ outcome }: { outcome: Outcome | null }) {
  const { t } = useTranslation('admin')
  if (!outcome) return null
  if (outcome.tone === 'ok') {
    return (
      <p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">
        {outcome.text}
      </p>
    )
  }
  const issues = outcome.issues ?? []
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900"
    >
      <p>{outcome.text}</p>
      {issues.length > 0 ? (
        <IssueList>
          {issues.slice(0, MAX_ISSUES).map((issue, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: issues can repeat and never reorder
            <li key={index}>
              {issue.path ? `${issue.path}: ` : ''}
              {issue.message}
            </li>
          ))}
          {issues.length > MAX_ISSUES ? (
            <li className="list-none font-sans">
              {t('presets.moreIssues', { count: issues.length - MAX_ISSUES })}
            </li>
          ) : null}
        </IssueList>
      ) : null}
    </div>
  )
}

/** Admins add, replace and delete the presets students pick on the start page. */
export function AdminPresetsSection({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation(['admin', 'auth', 'customPreset'])
  const heading = useRef<HTMLHeadingElement>(null)
  const addInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  // Which preset the replace file input is for; set right before the file dialog opens.
  const replaceTarget = useRef<PresetSummary | null>(null)
  const [presets, setPresets] = useState<PresetSummary[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  // null when idle; 'add' for an upload, otherwise the id of the preset being replaced or deleted.
  const [busy, setBusy] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [deleting, setDeleting] = useState<PresetSummary | null>(null)
  const [replacing, setReplacing] = useState<{ preset: PresetSummary; file: File } | null>(null)
  // Which row's delete is running, so the spinner shows on Delete rather than Replace.
  const deletingId = useRef<string | null>(null)

  const load = useCallback(async () => {
    try {
      setPresets(await presetApi.list())
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const describeError = (error: unknown): Outcome => {
    if (error instanceof InvalidPresetError) {
      return { tone: 'error', text: t(`presets.reasons.${error.reason}`), issues: error.issues }
    }
    const code = error instanceof ApiError ? error.code : ''
    const text =
      code === 'preset_exists'
        ? t('presets.exists')
        : code === 'payload_too_large'
          ? t('presets.tooLarge')
          : code === 'not_found'
            ? t('presets.notFound')
            : t('messages.failed')
    return { tone: 'error', text }
  }

  const run = async (target: string, action: () => Promise<string>) => {
    setBusy(target)
    setOutcome(null)
    try {
      setOutcome({ tone: 'ok', text: await action() })
      onChanged()
    } catch (error) {
      setOutcome(describeError(error))
    } finally {
      setBusy(null)
      void load()
    }
  }

  const takeFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null
    // Cleared so choosing the same file again fires another change event.
    event.target.value = ''
    return file
  }

  const onAddFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = takeFile(event)
    if (!file) return
    void run('add', async () => {
      const saved = await adminApi.createPreset(await file.text())
      return t('presets.added', { name: presetLabel(saved.preset) })
    })
  }

  const onReplaceFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = takeFile(event)
    const target = replaceTarget.current
    if (file && target) setReplacing({ preset: target, file })
  }

  const replace = ({ preset, file }: { preset: PresetSummary; file: File }) => {
    deletingId.current = null
    void run(preset.id, async () => {
      const saved = await adminApi.replacePreset(preset.id, await file.text())
      return t('presets.replaced', { name: presetLabel(saved.preset) })
    })
  }

  return (
    <section aria-labelledby="admin-presets" className="space-y-3">
      <h2 ref={heading} tabIndex={-1} id="admin-presets" className="text-lg font-semibold outline-none">
        {t('presets.heading')}
      </h2>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('presets.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          loading={busy === 'add'}
          disabled={busy !== null}
          onClick={() => addInput.current?.click()}
        >
          {busy === 'add' ? null : <FilePlus2 aria-hidden className="size-4" />}
          {busy === 'add' ? t('presets.uploading') : t('presets.add')}
        </Button>
        <input
          ref={addInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t('presets.addInput')}
          onChange={onAddFile}
        />
        <input
          ref={replaceInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t('presets.replaceInput')}
          onChange={onReplaceFile}
        />
      </div>
      <OutcomeMessage outcome={outcome} />
      <div className={`${cardClass} overflow-x-auto p-0`}>
        {presets === null ? (
          loadError ? (
            <div className="space-y-2 p-4">
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {t('presets.loadError')}
              </p>
              <Button
                size="sm"
                onClick={() => {
                  // The button disappears with the error.
                  heading.current?.focus()
                  setLoadError(false)
                  void load()
                }}
              >
                {t('auth:account.plan.retry')}
              </Button>
            </div>
          ) : (
            <LoadingText className="p-4">{t('loading', { ns: 'common' })}</LoadingText>
          )
        ) : presets.length === 0 ? (
          <p className="p-4 text-sm text-zinc-600 dark:text-zinc-400">{t('presets.empty')}</p>
        ) : (
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-zinc-600 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2 font-medium">{t('presets.columns.programme')}</th>
                <th className="px-2 py-2 font-medium">{t('presets.columns.university')}</th>
                <th className="px-2 py-2 font-medium">{t('presets.columns.poVersion')}</th>
                <th className="px-2 py-2 font-medium">{t('presets.columns.updated')}</th>
                <th className="px-4 py-2 font-medium">{t('presets.columns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {presets.map((preset) => (
                <tr key={preset.id} className="border-t border-zinc-200 align-top dark:border-zinc-800">
                  <td className="px-4 py-2 font-medium">{presetTitle(preset)}</td>
                  <td className="px-2 py-2">{preset.universityName}</td>
                  <td className="px-2 py-2">
                    <span className="line-clamp-3 min-w-40" title={preset.poVersion}>
                      {preset.poVersion}
                    </span>
                  </td>
                  <td className="px-2 py-2 tabular-nums">{formatDateTime(preset.updatedAt)}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === preset.id && deletingId.current !== preset.id}
                        disabled={busy !== null}
                        aria-label={t('presets.replaceLabel', { name: presetLabel(preset) })}
                        onClick={() => {
                          replaceTarget.current = preset
                          replaceInput.current?.click()
                        }}
                      >
                        {t('presets.replace')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === preset.id && deletingId.current === preset.id}
                        disabled={busy !== null}
                        className="text-red-700 dark:text-red-400"
                        aria-label={t('presets.deleteLabel', { name: presetLabel(preset) })}
                        onClick={() => setDeleting(preset)}
                      >
                        {t('presets.delete')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('presets.footnote')}</p>
      <ConfirmDialog
        open={replacing !== null}
        onOpenChange={(open) => {
          if (!open) setReplacing(null)
        }}
        title={t('customPreset:replace.title')}
        description={
          replacing
            ? t('customPreset:replace.description', {
                name: presetLabel(replacing.preset),
                file: replacing.file.name,
              })
            : ''
        }
        confirmLabel={t('customPreset:replace.confirm')}
        destructive
        onConfirm={() => {
          setReplacing(null)
          if (replacing) replace(replacing)
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('presets.confirmDelete.title')}
        description={deleting ? t('presets.confirmDelete.description', { name: presetLabel(deleting) }) : ''}
        confirmLabel={t('presets.confirmDelete.label')}
        destructive
        onConfirm={() => {
          const target = deleting
          setDeleting(null)
          if (!target) return
          deletingId.current = target.id
          void run(target.id, async () => {
            await adminApi.deletePreset(target.id)
            return t('presets.deleted', { name: presetLabel(target) })
          })
        }}
      />
    </section>
  )
}
