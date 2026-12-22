import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { type CreatedShare, type ShareStatus, shareApi } from '../../lib/api.ts'
import { formatDateTime, useAccountSync } from '../account-sync.tsx'
import { useAnnounce } from '../announcer.tsx'
import { Button } from '../ui/button.tsx'
import { ConfirmDialog, Dialog } from '../ui/dialog.tsx'
import { LoadingText } from '../ui/spinner.tsx'

const linkClass = 'font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300'

export function ShareDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation(['dialogs', 'common', 'auth', 'board'])
  const { sync, user, state } = useAccountSync()
  const announce = useAnnounce()
  const planId = user && state.kind !== 'loading' ? sync.linkedPlanId() : null
  const inputId = useId()
  const onceId = useId()
  const noLinkRef = useRef<HTMLParagraphElement>(null)
  const [status, setStatus] = useState<ShareStatus | null>(null)
  const [created, setCreated] = useState<CreatedShare | null>(null)
  const [busy, setBusy] = useState<'status' | 'create' | 'revoke' | null>(null)
  const [error, setError] = useState<'statusError' | 'genericError' | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState<'replace' | 'revoke' | null>(null)
  /** Counts up with every request and on closing, so a late answer changes nothing. */
  const latest = useRef(0)

  const run = useCallback(
    async <T,>(kind: 'status' | 'create' | 'revoke', answer: Promise<T>, done: (result: T) => void) => {
      const request = ++latest.current
      setBusy(kind)
      setError(null)
      try {
        const result = await answer
        if (request === latest.current) done(result)
      } catch {
        if (request === latest.current) setError(kind === 'status' ? 'statusError' : 'genericError')
      } finally {
        if (request === latest.current) setBusy(null)
      }
    },
    [],
  )

  useEffect(() => {
    if (!open || !planId) return
    setCreated(null)
    setCopied(false)
    setStatus(null)
    void run('status', shareApi.status(planId), setStatus)
    return () => {
      latest.current++
    }
  }, [open, planId, run])

  const createLink = (id: string) =>
    run('create', shareApi.create(id), (share) => {
      setCopied(false)
      setCreated(share)
      setStatus({ active: true, createdAt: share.createdAt, includeGrades: share.includeGrades })
    })

  const revokeLink = (id: string) =>
    run('revoke', shareApi.revoke(id), () => {
      setCopied(false)
      setCreated(null)
      setStatus({ active: false, createdAt: null, includeGrades: false })
    })

  // The new link is shown only once and appears above the button, so it takes the focus.
  useEffect(() => {
    if (created) document.getElementById(inputId)?.focus()
  }, [created, inputId])

  // Turning the link off removes the button that had the focus.
  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && status?.active === false) noLinkRef.current?.focus()
    wasActive.current = status?.active === true
  }, [status])

  const copy = async () => {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created.url)
      setCopied(true)
      announce(t('share.copied'))
    } catch {
      document.getElementById(inputId)?.focus()
    }
  }

  let body: React.ReactNode
  if (!user) {
    body = (
      <p className="text-sm">
        <Trans
          t={t}
          i18nKey="share.signedOut"
          components={{
            signIn: <Link to="/sign-in" className={linkClass} />,
            signUp: <Link to="/sign-up" className={linkClass} />,
          }}
        />
      </p>
    )
  } else if (state.kind === 'loading') {
    body = <LoadingText>{t('common:loading')}</LoadingText>
  } else if (!planId) {
    const limitReached = state.kind === 'no_account_plan' && state.limitReached === true
    body = (
      <div className="space-y-3 text-sm">
        {state.kind === 'error' ? (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {t('auth:sync.banner.errorText')}
          </p>
        ) : (
          <p role={limitReached ? 'alert' : undefined}>
            {limitReached ? t('board:storage.limitReached') : t('share.saveFirst')}
          </p>
        )}
        {state.kind === 'error' ? (
          <Button variant="primary" onClick={() => void sync.retry()}>
            {t('auth:sync.banner.retry')}
          </Button>
        ) : state.kind === 'no_account_plan' && !limitReached ? (
          <Button variant="primary" onClick={() => void sync.uploadLocal()}>
            {t('share.saveToAccount')}
          </Button>
        ) : state.kind === 'saving' ? (
          // The button goes away once saving starts; the link options appear when the plan is in the account.
          <LoadingText>{t('common:loading')}</LoadingText>
        ) : null}
      </div>
    )
  } else {
    body = (
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">{t('share.explanation')}</p>
        {error ? (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {t(`share.${error}`)}
          </p>
        ) : null}
        {created ? (
          <div className="space-y-2">
            <label htmlFor={inputId} className="block font-medium">
              {t('share.linkLabel')}
            </label>
            <div className="flex gap-2">
              <input
                id={inputId}
                readOnly
                aria-describedby={onceId}
                value={created.url}
                onFocus={(event) => event.target.select()}
                className="h-10 min-w-0 flex-1 rounded-lg bg-white px-3 text-base sm:text-sm ring-1 ring-zinc-300 ring-inset dark:bg-zinc-950 dark:ring-zinc-700"
              />
              <Button onClick={copy}>{copied ? t('share.copied') : t('share.copy')}</Button>
            </div>
            <p id={onceId} className="text-xs text-zinc-600 dark:text-zinc-400">
              {t('share.shownOnce')}
            </p>
          </div>
        ) : status?.active ? (
          <p>
            {status.createdAt
              ? t('share.activeSince', { date: formatDateTime(status.createdAt) })
              : t('share.active')}
          </p>
        ) : status ? (
          <p ref={noLinkRef} tabIndex={-1} className="outline-none">
            {t('share.noLink')}
          </p>
        ) : error ? null : (
          <LoadingText>{t('common:loading')}</LoadingText>
        )}
        <div className="flex flex-wrap gap-2">
          {status ? (
            <Button
              variant="primary"
              loading={busy === 'create'}
              disabled={busy !== null}
              onClick={() => (status.active ? setConfirm('replace') : void createLink(planId))}
            >
              {status.active ? t('share.createNew') : t('share.create')}
            </Button>
          ) : error ? (
            <Button variant="primary" onClick={() => void run('status', shareApi.status(planId), setStatus)}>
              {t('auth:sync.banner.retry')}
            </Button>
          ) : null}
          {status?.active ? (
            <Button
              variant="danger"
              loading={busy === 'revoke'}
              disabled={busy !== null}
              onClick={() => setConfirm('revoke')}
            >
              {t('share.revoke')}
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('share.title')}>
      {body}
      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(next) => setConfirm(next ? 'revoke' : null)}
        title={t('share.revokeTitle')}
        description={t('share.revokeBody')}
        confirmLabel={t('share.revoke')}
        destructive
        onConfirm={() => planId && void revokeLink(planId)}
      />
      <ConfirmDialog
        open={confirm === 'replace'}
        onOpenChange={(next) => setConfirm(next ? 'replace' : null)}
        title={t('share.replaceTitle')}
        description={t('share.replaceBody')}
        confirmLabel={t('share.createNew')}
        destructive
        onConfirm={() => planId && void createLink(planId)}
      />
      <div className="mt-5 flex justify-end">
        <Button onClick={() => onOpenChange(false)}>{t('common:actions.close')}</Button>
      </div>
    </Dialog>
  )
}
