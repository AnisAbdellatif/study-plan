import { formatTerm, type Plan, resetPlan, setStartTerm } from '@study-plan/shared'
import { useNavigate } from '@tanstack/react-router'
import { Download, EllipsisVertical, Upload } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isLocale, LOCALES } from '../i18n/config.ts'
import { currentLocale } from '../i18n/index.ts'
import { setTheme, THEME_CHOICES, type ThemeChoice, useThemeChoice } from '../lib/theme.ts'
import { useGuestStore } from '../store/guest-store.ts'
import { AccountButton } from './account-button.tsx'
import { useAccountSync } from './account-sync.tsx'
import { AdminButton } from './admin-button.tsx'
import { useAnnounce } from './announcer.tsx'
import { ImportGradesDialog } from './board/import-grades-dialog.tsx'
import { ShareDialog } from './board/share-dialog.tsx'
import { StartTermDialog } from './board/start-term-dialog.tsx'
import { BrandMark } from './brand-logo.tsx'
import { useImportPlan } from './import-plan-button.tsx'
import { LanguageMenu } from './language-menu.tsx'
import { PlanSwitcher } from './plan-switcher.tsx'
import { ThemeToggle } from './theme-toggle.tsx'
import { Button } from './ui/button.tsx'
import { ConfirmDialog } from './ui/dialog.tsx'
import {
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from './ui/menu.tsx'
import { useExportPlan } from './use-export-plan.ts'

type HeaderDialog = 'importGrades' | 'share' | 'startTerm' | 'restore' | 'delete'

export function AppHeader({ plan }: { plan: Plan }) {
  const { t, i18n } = useTranslation(['board', 'common', 'dialogs'])
  const themeChoice = useThemeChoice()
  const importer = useImportPlan()
  const locale = isLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'de'
  const store = useGuestStore()
  const navigate = useNavigate()
  const announce = useAnnounce()
  const exportPlan = useExportPlan()
  const { sync, sessionPending, sessionFailed } = useAccountSync()
  /** The open dialog and the plan it is about. It closes when another tab opens a different plan here. */
  const [dialog, setDialog] = useState<{
    kind: HeaderDialog
    planId: string
    accountPlanId: string | null
  } | null>(null)
  const [clearResults, setClearResults] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)

  const openDialog = (kind: HeaderDialog) =>
    setDialog({ kind, planId: plan.id, accountPlanId: sync.linkedPlanId() })
  const dialogProps = (kind: HeaderDialog) => ({
    open: dialog?.kind === kind && dialog.planId === plan.id,
    onOpenChange: (open: boolean) => (open ? openDialog(kind) : setDialog(null)),
  })
  const accountPlanId = dialog?.accountPlanId ?? null

  /** Deletes the plan here and in the account. Another account plan takes its place when there is one. */
  const deletePlan = async () => {
    const name = plan.name
    setDeleteFailed(false)
    if (accountPlanId !== null) {
      const result = await sync.deleteCurrentPlan(accountPlanId)
      if (result.status === 'failed') return setDeleteFailed(true)
      if (result.nextId !== null) {
        announce(t('header.deleteDoneOpened', { name, next: store.getState().plan?.name ?? '' }))
        return
      }
    } else if ((sessionPending || sessionFailed) && sync.linkedUserId() !== null) {
      // The plan is in an account that can't be reached; removing only this copy would look like deleting it.
      return setDeleteFailed(true)
    } else {
      store.replacePlan(null)
    }
    await navigate({ to: '/start' })
    announce(t('header.deleteDone', { name }))
  }

  return (
    <header className="space-y-3">
      {/* Brand and actions share the first row; the plan name gets the full width below, so phones don't cut it. */}
      <div className="flex items-center justify-between gap-2">
        <span className="sm:hidden">
          <BrandMark />
        </span>
        <span className="hidden sm:block">
          <BrandMark size="lg" />
        </span>
        <div className="flex items-center gap-1 sm:gap-2 print:hidden">
          {/* On phones language, theme, export and import live in the menu instead. */}
          <span className="hidden sm:contents">
            <LanguageMenu />
            <ThemeToggle />
          </span>
          {/* The labels of the wider controls only fit next to each other on large screens. */}
          <AdminButton labelClassName="sr-only lg:not-sr-only" />
          <AccountButton />
          <span className="hidden sm:contents">
            <Button title={t('header.export')} onClick={() => exportPlan(plan)}>
              <Download aria-hidden className="size-4" />
              <span className="sr-only lg:not-sr-only">{t('header.export')}</span>
            </Button>
            <Button title={t('dialogs:importPlan.label')} onClick={importer.open}>
              <Upload aria-hidden className="size-4" />
              <span className="sr-only lg:not-sr-only">{t('dialogs:importPlan.label')}</span>
            </Button>
          </span>
          <MenuRoot>
            <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={t('header.moreActions')} />}>
              <EllipsisVertical aria-hidden className="size-4" />
            </MenuTrigger>
            <MenuContent>
              <div className="sm:hidden">
                <MenuItem onClick={() => exportPlan(plan)}>
                  <Download aria-hidden className="size-4" />
                  {t('header.export')}
                </MenuItem>
                <MenuItem onClick={importer.open}>
                  <Upload aria-hidden className="size-4" />
                  {t('dialogs:importPlan.label')}
                </MenuItem>
                <MenuSeparator />
              </div>
              <MenuItem onClick={() => openDialog('importGrades')}>{t('header.importGrades')}</MenuItem>
              <MenuItem onClick={() => openDialog('share')}>{t('header.sharePlan')}</MenuItem>
              <MenuItem onClick={() => void navigate({ to: '/print' })}>{t('header.print')}</MenuItem>
              <MenuItem onClick={() => void navigate({ to: '/plan/update' })}>
                {t('header.updateProgramme')}
              </MenuItem>
              <MenuItem onClick={() => openDialog('startTerm')}>{t('header.changeStartTerm')}</MenuItem>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  setClearResults(false)
                  openDialog('restore')
                }}
              >
                {t('header.restoreDefault')}
              </MenuItem>
              <MenuItem className="text-red-700 dark:text-red-400" onClick={() => openDialog('delete')}>
                {t('header.deletePlan')}
              </MenuItem>
              <div className="sm:hidden">
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{t('common:theme.label')}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={themeChoice}
                    onValueChange={(value) => setTheme(value as ThemeChoice)}
                  >
                    {THEME_CHOICES.map((option) => (
                      <MenuRadioItem key={option} value={option}>
                        {t(`common:theme.${option}`)}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuGroup>
                  <MenuGroupLabel>{t('common:language.label')}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={locale}
                    onValueChange={(value: unknown) => {
                      if (isLocale(value)) void i18n.changeLanguage(value)
                    }}
                  >
                    {LOCALES.map((option) => (
                      <MenuRadioItem key={option} value={option} lang={option}>
                        {t(`common:language.${option}`)}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              </div>
            </MenuContent>
          </MenuRoot>
        </div>
      </div>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h1 title={plan.name} className="text-lg font-semibold break-words sm:truncate sm:text-xl">
            {plan.name}
          </h1>
          {/* Regulation names can be a whole paragraph; phones show two lines, wider screens one. */}
          <p
            title={`${plan.preset.universityName} · ${plan.preset.poVersion}`}
            className="text-sm text-zinc-600 max-sm:line-clamp-2 sm:truncate dark:text-zinc-400"
          >
            {plan.preset.universityName} · {plan.preset.poVersion}
          </p>
        </div>
        <div className="shrink-0 print:hidden">
          <PlanSwitcher plan={plan} />
        </div>
      </div>
      {deleteFailed ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {t('plans.deleteError')}
        </p>
      ) : null}
      <div
        aria-hidden
        className="h-px bg-linear-to-r from-indigo-500/60 via-sky-400/40 to-transparent print:hidden dark:from-indigo-400/60 dark:via-sky-400/30"
      />
      {importer.element}
      <ImportGradesDialog key={`grades-${plan.id}`} plan={plan} {...dialogProps('importGrades')} />
      <ShareDialog key={`share-${plan.id}`} {...dialogProps('share')} />
      <StartTermDialog
        key={`term-${plan.id}`}
        {...dialogProps('startTerm')}
        plan={plan}
        onSave={(term) => {
          store.updatePlan((current) => setStartTerm(current, term))
          setDialog(null)
          announce(t('startTerm.changed', { term: formatTerm(term, currentLocale()) }))
        }}
      />
      <ConfirmDialog
        {...dialogProps('restore')}
        title={t('header.restoreDefaultTitle')}
        description={t('header.restoreDefaultDescription')}
        confirmLabel={t('header.restoreDefaultConfirm')}
        destructive={clearResults}
        onConfirm={() => {
          store.updatePlan((current) => resetPlan(current, { clearResults }))
          announce(t(clearResults ? 'header.restoreDefaultDoneCleared' : 'header.restoreDefaultDone'))
        }}
      >
        <label className="mt-3 flex items-start gap-2 text-sm text-zinc-900 dark:text-zinc-100">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-indigo-600"
            checked={clearResults}
            onChange={(event) => setClearResults(event.target.checked)}
          />
          <span>{t('header.restoreDefaultClearResults')}</span>
        </label>
      </ConfirmDialog>
      <ConfirmDialog
        {...dialogProps('delete')}
        title={t('plans.deleteTitle', { name: plan.name })}
        description={t(
          accountPlanId !== null ? 'header.deleteDescriptionAccount' : 'header.deleteDescription',
        )}
        confirmLabel={t('header.deleteConfirm')}
        destructive
        onConfirm={() => void deletePlan()}
      />
    </header>
  )
}
