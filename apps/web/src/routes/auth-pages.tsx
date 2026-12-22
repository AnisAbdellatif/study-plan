import { Link, Navigate, useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { describeSyncState, formatDateTime, useAccountSync } from '../components/account-sync.tsx'
import { BrandMark } from '../components/brand-logo.tsx'
import { Button } from '../components/ui/button.tsx'
import { ConfirmDialog } from '../components/ui/dialog.tsx'
import { LoadingText, Spinner } from '../components/ui/spinner.tsx'
import { useSignOut } from '../components/use-sign-out.tsx'
import { currentLocale } from '../i18n/index.ts'
import { ApiError, notificationApi, type PlanOverview, type PlanSummary, planApi } from '../lib/api.ts'
import { appGradeKeyring } from '../lib/app-grade-keyring.ts'
import { authClient } from '../lib/auth-client.ts'
import {
  type AuthError,
  authResult,
  describeAuthError,
  MIN_PASSWORD_LENGTH,
} from '../lib/auth-client-errors.ts'
import { downloadJson } from '../lib/files.ts'
import { createGradeSealer, openExportedPlans } from '../lib/grade-sealer.ts'
import { useGuestState } from '../store/guest-store.ts'

export { describeAuthError, MIN_PASSWORD_LENGTH }

const inputClass =
  'mt-1 h-10 w-full rounded-lg bg-white px-3 text-base ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 sm:text-sm dark:bg-zinc-950 dark:ring-zinc-700'
const cardClass =
  'mt-6 space-y-4 rounded-xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800'
const linkClass = 'font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300'

const VERIFIED_CALLBACK = '/sign-in?verified=1'

const EMAIL_PATTERN = /^\S+@\S+$/

/** Forms skip the browser's own checks (noValidate), which speak the browser's language, and check here instead. */
function validateCredentials(email: string | null, password: string | null, minLength = 0): AuthError | null {
  if (email !== null) {
    if (!email.trim()) return { code: 'EMAIL_REQUIRED' }
    if (!EMAIL_PATTERN.test(email.trim())) return { code: 'INVALID_EMAIL' }
  }
  if (password !== null) {
    if (!password) return { code: 'PASSWORD_REQUIRED' }
    if (password.length < minLength) return { code: 'PASSWORD_TOO_SHORT' }
  }
  return null
}

const emailInvalid = (error: AuthError | null) =>
  !!error &&
  (error.code === 'EMAIL_REQUIRED' ||
    error.code === 'INVALID_EMAIL' ||
    !!error.code?.startsWith('USER_ALREADY_EXISTS') ||
    error.status === 401)
const passwordInvalid = (error: AuthError | null) =>
  !!error &&
  (error.code === 'PASSWORD_REQUIRED' || error.code === 'PASSWORD_TOO_SHORT' || error.status === 401)

function AuthLayout({
  title,
  intro,
  back,
  children,
}: {
  title: string
  intro?: ReactNode
  /** A labelled way back, shown above everything else. */
  back?: { to: '/' | '/start'; label: string }
  children: ReactNode
}) {
  return (
    <main className="mx-auto flex min-h-[80dvh] max-w-md flex-col justify-center px-4 py-10">
      {back ? (
        <Link
          to={back.to}
          className="mb-6 inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1.5 -ml-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {back.label}
        </Link>
      ) : null}
      <Link
        to="/"
        className="w-fit rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      >
        <BrandMark />
      </Link>
      <h1 className="mt-1 text-2xl font-semibold">{title}</h1>
      {intro ? <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{intro}</p> : null}
      {children}
    </main>
  )
}

function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & Omit<React.ComponentProps<'input'>, 'id' | 'className'>) {
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input id={id} className={inputClass} aria-describedby={hint ? hintId : undefined} {...input} />
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

function Alert({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'success' }) {
  return (
    <p
      role={tone === 'danger' ? 'alert' : 'status'}
      className={
        tone === 'danger'
          ? 'rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-100 dark:ring-red-900'
          : 'rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-950 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-100 dark:ring-emerald-900'
      }
    >
      {children}
    </p>
  )
}

export function SignInPage() {
  const { t } = useTranslation('auth')
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { verified?: unknown; error?: unknown }
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)
  const [resent, setResent] = useState(false)
  const [resending, setResending] = useState(false)
  const [resendError, setResendError] = useState<AuthError | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const invalid = validateCredentials(email, password)
    if (invalid) return setError(invalid)
    setPending(true)
    setError(null)
    const result = await authResult(authClient.signIn.email({ email, password }))
    // Started right away, so syncing, which starts with the new session, waits for the key instead of asking.
    const accountId = result.data?.user?.id
    if (accountId) void appGradeKeyring.remember(password, accountId)
    setPending(false)
    if (result.error) setError(result.error)
    else void navigate({ to: '/' })
  }

  const resend = async () => {
    setResending(true)
    const result = await authResult(
      authClient.sendVerificationEmail({ email, callbackURL: VERIFIED_CALLBACK }),
    )
    setResending(false)
    setResendError(result.error)
    if (!result.error) setResent(true)
  }

  return (
    <AuthLayout title={t('signIn.title')} intro={t('signIn.intro')}>
      <form onSubmit={submit} noValidate className={cardClass}>
        {/* Better Auth sends expired and invalid links to the same address, with an error added. */}
        {error ? null : search.error ? (
          <Alert>{t('signIn.verificationFailed')}</Alert>
        ) : search.verified ? (
          <Alert tone="success">{t('signIn.verified')}</Alert>
        ) : null}
        {error ? <Alert>{describeAuthError(error)}</Alert> : null}
        {error?.status === 403 ? (
          resent ? (
            <Alert tone="success">{t('signIn.verificationResent')}</Alert>
          ) : (
            <>
              {resendError ? <Alert>{describeAuthError(resendError)}</Alert> : null}
              <Button size="sm" loading={resending} onClick={() => void resend()}>
                {t('signIn.resendVerification')}
              </Button>
            </>
          )
        ) : null}
        <Field
          label={t('fields.email')}
          type="email"
          autoComplete="email"
          required
          aria-invalid={emailInvalid(error) || undefined}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label={t('fields.password')}
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={passwordInvalid(error) || undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" variant="primary" className="w-full" loading={pending}>
          {pending ? t('signIn.pending') : t('signIn.submit')}
        </Button>
      </form>
      <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
        <Link to="/forgot-password" className={linkClass}>
          {t('signIn.forgotPassword')}
        </Link>
        <Link to="/sign-up" className={linkClass}>
          {t('signIn.noAccount')}
        </Link>
      </div>
    </AuthLayout>
  )
}

export function SignUpPage() {
  const { t } = useTranslation('auth')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [resent, setResent] = useState(false)
  const [resending, setResending] = useState(false)
  const [resendError, setResendError] = useState<AuthError | null>(null)
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false)
  const privacyId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const invalid =
      validateCredentials(email, password, MIN_PASSWORD_LENGTH) ??
      (acceptedPrivacy ? null : { code: 'PRIVACY_REQUIRED' })
    if (invalid) return setError(invalid)
    setPending(true)
    setError(null)
    const result = await authResult(
      authClient.signUp.email({
        email,
        password,
        // Better Auth requires a name; the part before the @ avoids asking for more personal data.
        name: email.split('@')[0] || email,
        callbackURL: VERIFIED_CALLBACK,
        locale: currentLocale(),
      }),
    )
    setPending(false)
    if (result.error) setError(result.error)
    else setSentTo(email)
  }

  if (sentTo) {
    return (
      <AuthLayout title={t('signUp.checkTitle')}>
        <div className={cardClass}>
          <p className="text-sm">
            <Trans
              t={t}
              i18nKey="signUp.checkText"
              values={{ email: sentTo }}
              components={{ strong: <strong /> }}
            />
          </p>
          {resendError ? <Alert>{describeAuthError(resendError)}</Alert> : null}
          {resent ? (
            <Alert tone="success">{t('signUp.resent')}</Alert>
          ) : (
            <Button
              size="sm"
              loading={resending}
              onClick={async () => {
                setResending(true)
                const result = await authResult(
                  authClient.sendVerificationEmail({ email: sentTo, callbackURL: VERIFIED_CALLBACK }),
                )
                setResending(false)
                setResendError(result.error)
                if (!result.error) setResent(true)
              }}
            >
              {t('signUp.resend')}
            </Button>
          )}
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title={t('signUp.title')} intro={t('signUp.intro')}>
      <form onSubmit={submit} noValidate className={cardClass}>
        {error ? <Alert>{describeAuthError(error)}</Alert> : null}
        <Field
          label={t('fields.email')}
          type="email"
          autoComplete="email"
          required
          aria-invalid={emailInvalid(error) || undefined}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label={t('fields.password')}
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={passwordInvalid(error) || undefined}
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={128}
          hint={t('signUp.passwordHint', { min: MIN_PASSWORD_LENGTH })}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="flex items-start gap-2.5">
          <input
            id={privacyId}
            type="checkbox"
            required
            aria-invalid={error?.code === 'PRIVACY_REQUIRED' || undefined}
            checked={acceptedPrivacy}
            onChange={(event) => setAcceptedPrivacy(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-indigo-600"
          />
          <label htmlFor={privacyId} className="text-sm text-zinc-700 dark:text-zinc-300">
            <Trans
              t={t}
              i18nKey="signUp.privacyConsent"
              components={{
                // A new tab keeps the half-filled form.
                privacyLink: <Link to="/privacy" target="_blank" rel="noopener" className={linkClass} />,
              }}
            />
          </label>
        </div>
        <Button type="submit" variant="primary" className="w-full" loading={pending}>
          {pending ? t('signUp.pending') : t('signUp.submit')}
        </Button>
      </form>
      <p className="mt-4 text-sm">
        <Link to="/sign-in" className={linkClass}>
          {t('signUp.haveAccount')}
        </Link>
      </p>
    </AuthLayout>
  )
}

export function ForgotPasswordPage() {
  const { t } = useTranslation('auth')
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const invalid = validateCredentials(email, null)
    if (invalid) return setError(invalid)
    setPending(true)
    setError(null)
    const result = await authResult(authClient.requestPasswordReset({ email, redirectTo: '/reset-password' }))
    setPending(false)
    // Only rate limiting and a request that never arrived are reported. Everything else gets the same answer, even
    // a server error, which could come from sending the mail and so reveal that the account exists.
    if (result.error?.status === 429 || result.error?.code === 'NETWORK_ERROR') setError(result.error)
    else setDone(true)
  }

  return (
    <AuthLayout title={t('forgotPassword.title')} intro={t('forgotPassword.gradesWarning')}>
      <form onSubmit={submit} noValidate className={cardClass}>
        {done ? (
          <Alert tone="success">{t('forgotPassword.sent')}</Alert>
        ) : (
          <>
            {error ? <Alert>{describeAuthError(error)}</Alert> : null}
            <Field
              label={t('fields.email')}
              type="email"
              autoComplete="email"
              required
              aria-invalid={emailInvalid(error) || undefined}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" variant="primary" className="w-full" loading={pending}>
              {t('forgotPassword.submit')}
            </Button>
          </>
        )}
      </form>
      <p className="mt-4 text-sm">
        <Link to="/sign-in" className={linkClass}>
          {t('forgotPassword.back')}
        </Link>
      </p>
    </AuthLayout>
  )
}

export function ResetPasswordPage() {
  const { t } = useTranslation('auth')
  const search = useSearch({ strict: false }) as { token?: unknown; error?: unknown }
  const token = typeof search.token === 'string' ? search.token : null
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)
  const [done, setDone] = useState(false)

  if (!token || search.error) {
    return (
      <AuthLayout title={t('resetPassword.invalidTitle')}>
        <div className={cardClass}>
          <Alert>{describeAuthError({ code: 'INVALID_TOKEN' })}</Alert>
          <Link to="/forgot-password" className={linkClass}>
            {t('resetPassword.requestNew')}
          </Link>
        </div>
      </AuthLayout>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const invalid = validateCredentials(null, password, MIN_PASSWORD_LENGTH)
    if (invalid) return setError(invalid)
    if (password !== confirmation) {
      setError({ code: 'PASSWORDS_DIFFER' })
      return
    }
    setPending(true)
    setError(null)
    const result = await authResult(authClient.resetPassword({ newPassword: password, token }))
    setPending(false)
    if (result.error) setError(result.error)
    else setDone(true)
  }

  return (
    <AuthLayout title={t('resetPassword.title')} intro={t('resetPassword.gradesWarning')}>
      {done ? (
        <div className={cardClass}>
          <Alert tone="success">{t('resetPassword.done')}</Alert>
          <Link to="/sign-in" className={linkClass}>
            {t('resetPassword.signInNow')}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className={cardClass}>
          {error ? (
            <Alert>
              {error.code === 'PASSWORDS_DIFFER' ? t('errors.passwordsDiffer') : describeAuthError(error)}
            </Alert>
          ) : null}
          <Field
            label={t('resetPassword.newPassword')}
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={passwordInvalid(error) || undefined}
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Field
            label={t('resetPassword.repeatPassword')}
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={error?.code === 'PASSWORDS_DIFFER' || undefined}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
          <Button type="submit" variant="primary" className="w-full" loading={pending}>
            {t('resetPassword.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}

type ReminderState = { status: 'loading' } | { status: 'ready'; enabled: boolean } | { status: 'error' }

function ReminderSettings() {
  const { t } = useTranslation(['auth', 'common'])
  const [state, setState] = useState<ReminderState>({ status: 'loading' })
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const checkboxId = useId()

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const settings = await notificationApi.get()
      setState({ status: 'ready', enabled: settings.examReminders })
    } catch {
      setState({ status: 'error' })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async (enabled: boolean) => {
    setSaving(true)
    setSaveFailed(false)
    try {
      const settings = await notificationApi.update({ examReminders: enabled })
      setState({ status: 'ready', enabled: settings.examReminders })
    } catch {
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={cardClass} aria-labelledby="konto-erinnerungen">
      <h2 id="konto-erinnerungen" className="font-semibold">
        {t('reminders.title')}
      </h2>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('reminders.intro')}</p>
      {state.status === 'error' || saveFailed ? <Alert>{t('reminders.error')}</Alert> : null}
      {state.status === 'error' ? (
        <Button onClick={() => void load()}>{t('account.plan.retry')}</Button>
      ) : null}
      {state.status === 'loading' ? (
        <LoadingText>{t('common:loading')}</LoadingText>
      ) : state.status === 'ready' ? (
        <div className="flex items-start gap-2 text-sm">
          <input
            id={checkboxId}
            type="checkbox"
            className="mt-0.5 size-4 accent-indigo-600"
            checked={state.enabled}
            disabled={saving}
            onChange={(event) => void toggle(event.target.checked)}
          />
          <label htmlFor={checkboxId}>{t('reminders.label')}</label>
          {saving ? <Spinner className="mt-0.5 text-zinc-500" /> : null}
        </div>
      ) : null}
    </section>
  )
}

/**
 * Changing the password goes through the same one-time e-mail link as a forgotten password: it proves access to
 * the address, the link works once and expires after an hour, and using it signs out every session.
 */
export function ChangePasswordSection({ email }: { email: string }) {
  const { t } = useTranslation('auth')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<AuthError | null>(null)

  const send = async () => {
    setPending(true)
    setError(null)
    const result = await authResult(authClient.requestPasswordReset({ email, redirectTo: '/reset-password' }))
    setPending(false)
    if (result.error) {
      setError(result.error)
      setSent(false)
    } else {
      setSent(true)
    }
  }

  return (
    <section className={cardClass} aria-labelledby="konto-passwort">
      <h2 id="konto-passwort" className="font-semibold">
        {t('account.password.title')}
      </h2>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('account.password.intro')}</p>
      {error ? <Alert>{describeAuthError(error)}</Alert> : null}
      {sent ? (
        <Alert tone="success">
          <Trans
            t={t}
            i18nKey="account.password.sent"
            values={{ email }}
            components={{ strong: <strong /> }}
          />
        </Alert>
      ) : null}
      <div>
        <Button onClick={() => void send()} loading={pending}>
          {pending
            ? t('account.password.pending')
            : sent
              ? t('account.password.resend')
              : t('account.password.submit')}
        </Button>
      </div>
    </section>
  )
}

/** The account's plans with the limit, and opening or deleting the ones not open in this browser. */
function AccountPlans() {
  const { t } = useTranslation(['auth', 'common'])
  const { sync, state } = useAccountSync()
  const navigate = useNavigate()
  const [overview, setOverview] = useState<PlanOverview | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [deleting, setDeleting] = useState<PlanSummary | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState(false)
  const [openError, setOpenError] = useState(false)

  const load = useCallback(async () => {
    try {
      setOverview(await planApi.overview())
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload once a save finished, e.g. a new plan was uploaded
  useEffect(() => {
    void load()
  }, [load, state.kind === 'synced'])

  const open = async (target: PlanSummary) => {
    setBusyId(target.id)
    setOpenError(false)
    setDeleteError(false)
    const opened = await sync.switchTo(target.id)
    setBusyId(null)
    // The password dialog for the plan's grades waits on the other pages.
    if (opened || ['locked', 'grades_unreadable'].includes(sync.getState().kind)) await navigate({ to: '/' })
    else setOpenError(true)
  }

  const remove = async (target: PlanSummary) => {
    setBusyId(target.id)
    setOpenError(false)
    setDeleteError(false)
    try {
      await planApi.remove(target.id)
      await load()
    } catch {
      setDeleteError(true)
    } finally {
      setBusyId(null)
    }
  }

  const activeId = sync.linkedPlanId()
  return (
    <section className={cardClass} aria-labelledby="konto-plaene">
      <h2 id="konto-plaene" className="font-semibold">
        {t('account.plans.title')}
      </h2>
      {loadError ? (
        <>
          <Alert>{t('account.plans.loadError')}</Alert>
          <Button onClick={() => void load()}>{t('account.plan.retry')}</Button>
        </>
      ) : null}
      {openError ? <Alert>{t('account.plans.openError')}</Alert> : null}
      {deleteError ? <Alert>{t('account.plans.deleteError')}</Alert> : null}
      {overview === null ? (
        loadError ? null : (
          <LoadingText>{t('common:loading')}</LoadingText>
        )
      ) : (
        <>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {overview.limit === null
              ? t('account.plans.usageUnlimited', { count: overview.plans.length })
              : t('account.plans.usage', { used: overview.plans.length, limit: overview.limit })}
          </p>
          {overview.plans.length === 0 ? (
            <p className="text-sm">{t('account.plans.empty')}</p>
          ) : (
            <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
              {overview.plans.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{item.name}</span>
                    <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                      {item.id === activeId
                        ? t('account.plans.open')
                        : t('account.plans.updated', { time: formatDateTime(item.updatedAt) })}
                    </span>
                  </span>
                  {item.id === activeId ? null : (
                    <span className="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busyId === item.id}
                        aria-label={t('account.plans.openLabel', { name: item.name })}
                        onClick={() => void open(item)}
                      >
                        {t('account.plans.openAction')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-700 dark:text-red-400"
                        disabled={busyId === item.id}
                        aria-label={t('account.plans.deleteLabel', { name: item.name })}
                        onClick={() => setDeleting(item)}
                      >
                        {t('account.plans.delete')}
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('account.plans.confirmTitle')}
        description={t('account.plans.confirmDescription', { name: deleting?.name ?? '' })}
        confirmLabel={t('account.plans.confirm')}
        destructive
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
      />
    </section>
  )
}

export function UnsubscribePage() {
  const { t } = useTranslation('auth')
  const search = useSearch({ strict: false }) as { token?: unknown; list?: unknown }
  const token = typeof search.token === 'string' ? search.token : ''
  // Calendar change alerts have their own link; everything else is the exam reminders.
  const calendar = search.list === 'calendar'
  const [state, setState] = useState<'idle' | 'pending' | 'done' | 'invalid' | 'error'>('idle')

  const unsubscribe = async () => {
    setState('pending')
    try {
      await notificationApi.unsubscribe(token, calendar ? 'calendar' : 'reminders')
      setState('done')
    } catch (error) {
      setState(error instanceof ApiError && error.status === 400 ? 'invalid' : 'error')
    }
  }

  return (
    <AuthLayout title={calendar ? t('unsubscribeCalendar.title') : t('unsubscribe.title')}>
      {token === '' ? (
        <Alert>{t('unsubscribe.incomplete')}</Alert>
      ) : state === 'done' ? (
        <Alert tone="success">{calendar ? t('unsubscribeCalendar.done') : t('unsubscribe.done')}</Alert>
      ) : (
        <div className="mt-6 space-y-4">
          {state === 'error' ? <Alert>{t('errors.generic')}</Alert> : null}
          {state === 'invalid' ? (
            <Alert>{calendar ? t('unsubscribeCalendar.invalid') : t('unsubscribe.invalid')}</Alert>
          ) : null}
          <p className="text-sm">
            {calendar ? t('unsubscribeCalendar.explanation') : t('unsubscribe.explanation')}
          </p>
          <Button variant="primary" loading={state === 'pending'} onClick={() => void unsubscribe()}>
            {calendar ? t('unsubscribeCalendar.submit') : t('unsubscribe.submit')}
          </Button>
        </div>
      )}
      <p className="mt-6 text-sm">
        {calendar ? (
          <Link to="/calendar" className={linkClass}>
            {t('unsubscribeCalendar.toCalendar')}
          </Link>
        ) : (
          <Link to="/account" className={linkClass}>
            {t('unsubscribe.toAccount')}
          </Link>
        )}
      </p>
    </AuthLayout>
  )
}

export function AccountPage() {
  const { t } = useTranslation(['auth', 'common'])
  const navigate = useNavigate()
  const account = useAccountSync()
  const { sync, state, user, sessionPending, sessionFailed, retrySession } = account
  const { plan } = useGuestState()
  const [password, setPassword] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [exportError, setExportError] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { signOut, busy: signingOut, element: signOutDialogs } = useSignOut(account)

  if (sessionPending) {
    return (
      <AuthLayout title={t('account.loadingTitle')}>
        <LoadingText className="mt-6">{t('common:loading')}</LoadingText>
      </AuthLayout>
    )
  }
  if (sessionFailed) {
    return (
      <AuthLayout title={t('account.loadingTitle')}>
        <div className={cardClass}>
          <Alert>{t('account.unreachable')}</Alert>
          <Button onClick={retrySession}>{t('account.plan.retry')}</Button>
        </div>
      </AuthLayout>
    )
  }
  if (!user) return <Navigate to="/sign-in" replace />

  const exportData = async () => {
    setExportError(false)
    setExporting(true)
    try {
      const response = await fetch('/api/account/export', { credentials: 'same-origin' })
      if (!response.ok) throw new Error(String(response.status))
      const filename =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        t('account.data.exportFilename')
      downloadJson(
        filename,
        await openExportedPlans(await response.json(), createGradeSealer(appGradeKeyring), user.id),
      )
    } catch {
      setExportError(true)
    } finally {
      setExporting(false)
    }
  }

  const deleteAccount = async () => {
    setDeleteError(null)
    setDeleting(true)
    const result = await authResult(authClient.deleteUser({ password }))
    if (result.error) {
      setDeleting(false)
      setDeleteError(
        result.error.status === 401 || result.error.status === 400
          ? t('errors.wrongPassword')
          : describeAuthError(result.error),
      )
      return
    }
    // The plan stays in this browser, as the text above the button promises, but belongs to no account any more.
    sync.stop()
    void appGradeKeyring.forget(user.id).catch(() => undefined)
    void navigate({ to: '/' })
  }

  return (
    <AuthLayout
      title={t('account.title')}
      back={
        plan ? { to: '/', label: t('account.backToPlan') } : { to: '/start', label: t('account.backHome') }
      }
    >
      <section className={cardClass} aria-labelledby="konto-plan">
        <h2 id="konto-plan" className="font-semibold">
          {t('account.plan.title')}
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          <Trans
            t={t}
            i18nKey="account.plan.signedInAs"
            values={{ email: user.email }}
            components={{ strong: <strong className="text-zinc-900 dark:text-zinc-100" /> }}
          />{' '}
          {describeSyncState(state, true)}.
        </p>
        <div className="flex flex-wrap gap-2">
          {state.kind === 'no_account_plan' && plan ? (
            // Once saving starts this button goes away and the spinner next to the status takes over.
            <Button variant="primary" onClick={() => void sync.uploadLocal()}>
              {t('account.plan.upload')}
            </Button>
          ) : null}
          {state.kind === 'error' ? (
            <Button onClick={() => void sync.retry()}>{t('account.plan.retry')}</Button>
          ) : null}
          {state.kind === 'saving' || state.kind === 'loading' ? (
            <Spinner className="self-center text-zinc-500" />
          ) : null}
          <Link to={plan ? '/' : '/start'} className={`${linkClass} self-center text-sm`}>
            {plan ? t('account.plan.open') : t('account.plan.create')}
          </Link>
        </div>
      </section>

      <AccountPlans />
      <ChangePasswordSection email={user.email} />
      <ReminderSettings />

      <section className={cardClass} aria-labelledby="konto-daten">
        <h2 id="konto-daten" className="font-semibold">
          {t('account.data.title')}
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('account.data.intro')}</p>
        {exportError ? <Alert>{t('account.data.exportError')}</Alert> : null}
        <div className="flex flex-wrap gap-2">
          <Button loading={exporting} onClick={() => void exportData()}>
            {t('account.data.download')}
          </Button>
          <Button variant="ghost" loading={signingOut} onClick={() => void signOut()}>
            {t('account.data.signOut')}
          </Button>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="konto-loeschen">
        <h2 id="konto-loeschen" className="font-semibold">
          {t('account.delete.title')}
        </h2>
        {user.role === 'superadmin' ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('account.delete.superadmin')}</p>
        ) : (
          <>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('account.delete.intro')}</p>
            {deleteError ? <Alert>{deleteError}</Alert> : null}
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                if (!password) return setDeleteError(describeAuthError({ code: 'PASSWORD_REQUIRED' }))
                setConfirmDelete(true)
              }}
              className="space-y-3"
            >
              <Field
                label={t('account.delete.passwordLabel')}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" variant="danger" loading={deleting}>
                {t('account.delete.submit')}
              </Button>
            </form>
          </>
        )}
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('account.delete.confirmTitle')}
        description={t('account.delete.confirmDescription')}
        confirmLabel={t('account.delete.confirm')}
        destructive
        onConfirm={() => void deleteAccount()}
      />
      {signOutDialogs}
    </AuthLayout>
  )
}
