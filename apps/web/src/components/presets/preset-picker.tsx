import { type Preset, presetSchema } from '@study-plan/shared'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type PresetSummary, presetApi } from '../../lib/api.ts'
import { PresetPreview } from '../programme-extraction/preset-preview.tsx'
import { hintClass, Section } from '../programme-extraction/section.tsx'
import { Button } from '../ui/button.tsx'
import { LoadingText } from '../ui/spinner.tsx'
import { PresetCombobox } from './preset-combobox.tsx'

export interface PresetPickerProps {
  /** The loaded preset of the current choice, null while nothing is chosen or it is loading. */
  preset: Preset | null
  onPresetChange: (preset: Preset | null) => void
  /** Rendered below the preview once the preset is loaded, usually the form that creates the plan. */
  children?: ReactNode
}

/** Start page section: pick one of the presets admins maintain. Works without an account. */
export function PresetPicker({ preset, onPresetChange, children }: PresetPickerProps) {
  const { t } = useTranslation(['start', 'auth'])
  const [presets, setPresets] = useState<PresetSummary[] | 'loading' | 'error'>('loading')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  // The latest choice; answers for an earlier one that arrive late are ignored.
  const requested = useRef<string | null>(null)
  const area = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    setPresets('loading')
    setPresets(await presetApi.list().catch(() => 'error' as const))
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const select = async (summary: PresetSummary) => {
    if (summary.id === selectedId && status !== 'error') return
    setSelectedId(summary.id)
    requested.current = summary.id
    onPresetChange(null)
    setStatus('loading')
    try {
      const loaded = presetSchema.parse(await presetApi.get(summary.id))
      if (requested.current !== summary.id) return
      onPresetChange(loaded)
      setStatus('idle')
    } catch {
      if (requested.current === summary.id) setStatus('error')
    }
  }

  const loadError = (message: string, retry: () => void) => (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {message}
      </p>
      <Button
        size="sm"
        onClick={() => {
          // The button disappears with the error.
          area.current?.focus()
          retry()
        }}
      >
        {t('auth:account.plan.retry')}
      </Button>
    </div>
  )

  return (
    <Section heading={t('presets.heading')}>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('presets.intro')}</p>
      <div ref={area} tabIndex={-1} className="space-y-4 outline-none">
        {presets === 'loading' ? (
          <LoadingText>{t('presets.loading')}</LoadingText>
        ) : presets === 'error' ? (
          loadError(t('presets.loadError'), () => void loadList())
        ) : presets.length === 0 ? (
          <p className="text-sm text-zinc-700 dark:text-zinc-300">{t('presets.empty')}</p>
        ) : (
          <PresetCombobox presets={presets} selectedId={selectedId} onSelect={(next) => void select(next)} />
        )}
        {status === 'loading' ? (
          <LoadingText>{t('presets.loadingPreset')}</LoadingText>
        ) : status === 'error' ? (
          loadError(t('presets.presetError'), () => {
            const chosen = Array.isArray(presets) ? presets.find(({ id }) => id === selectedId) : undefined
            if (chosen) void select(chosen)
          })
        ) : null}
      </div>
      {preset && status === 'idle' ? (
        <>
          <PresetPreview preset={preset} warnings={[]} />
          {children}
        </>
      ) : null}
      <p className={hintClass}>{t('presets.alternatives')}</p>
    </Section>
  )
}
