import { Link } from '@tanstack/react-router'
import { MessageCircle, RotateCcw, Send } from 'lucide-react'
import {
  type FormEvent,
  type KeyboardEvent,
  lazy,
  memo,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { type ChatStatus, chatApi } from '../lib/api.ts'
import { cn } from '../lib/cn.ts'
import { useAccountSync } from './account-sync.tsx'
import {
  ask,
  clearConversation,
  type Entry,
  forgetOtherConversations,
  setDraft,
  useConversation,
} from './study-assistant-store.ts'
import { Button } from './ui/button.tsx'
import { ConfirmDialog } from './ui/dialog.tsx'
import { LoadingText } from './ui/spinner.tsx'

function PlainAnswer({ children }: { children: string }) {
  return <p className="break-words whitespace-pre-line">{children}</p>
}

// If the chunk cannot load (offline, or a deploy replaced it), answers stay readable as plain text.
const ChatMarkdown = lazy(() => import('./chat-markdown.tsx').catch(() => ({ default: PlainAnswer })))

/** Holds the ID of the user who confirmed what the assistant sends where; anyone else is asked again. */
export const ASSISTANT_CONSENT_KEY = 'study-plan:assistant-consent'
const MAX_LENGTH = 4000

const SUGGESTIONS = ['summer', 'grade', 'thesis'] as const

const linkClass = 'font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300'

function readConsent(): string | null {
  try {
    return window.localStorage.getItem(ASSISTANT_CONSENT_KEY)
  } catch {
    return null
  }
}

/** One message of the conversation. Memoised, so typing a question does not parse every earlier answer again. */
const Message = memo(function Message({
  entry,
  onOpenModule,
}: {
  entry: Entry
  onOpenModule: (code: string) => void
}) {
  const { t } = useTranslation('board')
  return (
    <div className={cn('flex flex-col gap-1.5', entry.role === 'user' ? 'items-end' : 'items-start')}>
      <span className="sr-only">
        {entry.role === 'user' ? t('assistant.you') : t('assistant.assistantName')}:
      </span>
      {entry.role === 'user' ? (
        <p className="max-w-[90%] rounded-2xl bg-indigo-600 px-3 py-2 break-words whitespace-pre-line text-white">
          {entry.content}
        </p>
      ) : entry.content.trim() ? (
        <div className="max-w-[90%] min-w-0 rounded-2xl bg-white px-3 py-2 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
          <Suspense fallback={<p className="break-words whitespace-pre-line">{entry.content}</p>}>
            <ChatMarkdown>{entry.content}</ChatMarkdown>
          </Suspense>
        </div>
      ) : null}
      {entry.modules && entry.modules.length > 0 ? (
        <ul className="flex max-w-[90%] flex-wrap gap-1.5" aria-label={t('assistant.modules')}>
          {entry.modules.map((module) => (
            <li key={module.code}>
              <Button size="sm" onClick={() => onOpenModule(module.code)}>
                {module.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
})

/**
 * Questions about the programme of the open plan. The conversation is only kept in memory (see
 * study-assistant-store.ts), and the server sends the language model the programme data, never grades or other personal plan data.
 */
export function StudyAssistant({
  onOpenModule,
  className,
  layout = 'panel',
  showTitle = true,
}: {
  /** Opens a module named in an answer, e.g. in the board's details dialog. */
  onOpenModule: (code: string) => void
  className?: string
  /**
   * `panel`: fills a box of fixed height and the conversation scrolls inside it (dialog). `page`: the conversation is
   * part of the page, so only the page scrolls, and the question box sticks above the phone's bottom bar.
   */
  layout?: 'panel' | 'page'
  /** Off where the surrounding dialog already names the assistant. */
  showTitle?: boolean
}) {
  const { t } = useTranslation(['board', 'common', 'auth'])
  const { user, sync, sessionPending, sessionFailed } = useAccountSync()
  const userId = user?.id ?? null
  const planId = userId ? sync.linkedPlanId() : null
  const inputId = useId()
  const logRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<ChatStatus | 'loading' | 'error'>('loading')
  const [statusAttempt, setStatusAttempt] = useState(0)
  const [consentedUser, setConsentedUser] = useState(readConsent)
  const consented = userId !== null && consentedUser === userId
  const { entries, draft, error, pending } = useConversation(userId, planId)
  const sending = pending !== null
  const [confirmNew, setConfirmNew] = useState(false)
  const focusAfterConsent = useRef(false)

  // The consent notice replaces the question box, so once it is gone, keyboard focus moves to the new box.
  useEffect(() => {
    if (consented && focusAfterConsent.current) {
      focusAfterConsent.current = false
      document.getElementById(inputId)?.focus()
    }
  }, [consented, inputId])

  // Without an answer about the session it is not known who is here, so nothing is thrown away yet.
  useEffect(() => {
    if (!sessionPending && !sessionFailed) forgetOtherConversations(userId)
  }, [userId, sessionPending, sessionFailed])

  // biome-ignore lint/correctness/useExhaustiveDependencies: statusAttempt asks again after an error
  useEffect(() => {
    if (!userId) return
    let active = true
    setStatus('loading')
    chatApi
      .status()
      .then((next) => {
        if (active) setStatus(next)
      })
      .catch(() => {
        if (active) setStatus('error')
      })
    return () => {
      active = false
    }
  }, [userId, statusAttempt])

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever a message or the progress line appears
  useEffect(() => {
    if (entries.length === 0) return
    if (layout === 'page') {
      // The end marker's scroll margin keeps the newest message clear of the sticky question box.
      const end = endRef.current
      if (end && typeof end.scrollIntoView === 'function') end.scrollIntoView({ block: 'nearest' })
      return
    }
    const log = logRef.current
    if (log && typeof log.scrollTo === 'function') log.scrollTo({ top: log.scrollHeight })
  }, [entries, sending, layout])

  const title = showTitle ? (
    <p className="flex items-center gap-2 font-semibold">
      <MessageCircle aria-hidden className="size-4 text-indigo-600 dark:text-indigo-400" />
      {t('assistant.title')}
    </p>
  ) : null

  const shell = (children: React.ReactNode) => (
    // On a short landscape screen the dialog is lower than the notice, so in the panel this box scrolls.
    <div className={cn('space-y-3 text-sm', layout === 'panel' && '-m-1 overflow-y-auto p-1', className)}>
      {title}
      {children}
    </div>
  )

  if (sessionPending) return shell(<LoadingText>{t('common:loading')}</LoadingText>)
  if (!user) {
    return shell(
      <>
        <p>{t('assistant.signedOut')}</p>
        <p className="flex gap-4">
          <Link to="/sign-in" className={linkClass}>
            {t('assistant.signIn')}
          </Link>
          <Link to="/sign-up" className={linkClass}>
            {t('assistant.signUp')}
          </Link>
        </p>
      </>,
    )
  }
  if (!planId) return shell(<p>{t('assistant.saveFirst')}</p>)
  if (status === 'loading') return shell(<LoadingText>{t('common:loading')}</LoadingText>)
  if (status === 'error') {
    return shell(
      <>
        <p role="alert">{t('assistant.statusError')}</p>
        <Button onClick={() => setStatusAttempt((attempt) => attempt + 1)}>
          {t('auth:account.plan.retry')}
        </Button>
      </>,
    )
  }
  if (!status.available) return shell(<p>{t('assistant.unavailable')}</p>)

  if (!consented) {
    return shell(
      <div className="space-y-3 rounded-lg bg-indigo-50 p-3 ring-1 ring-indigo-200 dark:bg-indigo-950/40 dark:ring-indigo-900">
        <p className="font-medium">{t('assistant.consentTitle')}</p>
        <p>{t('assistant.consentText')}</p>
        <p>
          <Link to="/privacy" target="_blank" rel="noopener" className={linkClass}>
            {t('assistant.privacyLink')}
          </Link>
        </p>
        <Button
          variant="primary"
          onClick={() => {
            try {
              window.localStorage.setItem(ASSISTANT_CONSENT_KEY, user.id)
            } catch {
              // Without storage the notice returns on the next visit.
            }
            focusAfterConsent.current = true
            setConsentedUser(user.id)
          }}
        >
          {t('assistant.consentAccept')}
        </Button>
      </div>,
    )
  }

  const send = async (question: string) => {
    const remaining = await ask(user.id, planId, question)
    if (remaining === undefined) return
    setStatus((current) => (typeof current === 'object' ? { ...current, remaining } : current))
  }

  const startOver = () => {
    clearConversation(user.id, planId)
    // The button that was pressed is gone now.
    document.getElementById(inputId)?.focus()
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void send(draft)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send(draft)
    }
  }

  // Null means an admin lifted the daily limit for this account.
  const exhausted = status.remaining !== null && status.remaining <= 0

  return (
    <div className={cn('flex flex-col gap-3 text-sm', layout === 'panel' && 'min-h-0', className)}>
      <div className={cn('flex min-h-8 items-center gap-2', showTitle ? 'justify-between' : 'justify-end')}>
        {title}
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-600 tabular-nums dark:text-zinc-400">
            {status.remaining === null
              ? t('assistant.unlimited')
              : t('assistant.remaining', { count: status.remaining })}
          </span>
          {entries.length > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => (entries.length > 2 ? setConfirmNew(true) : startOver())}
            >
              <RotateCcw aria-hidden className="size-4" />
              {t('assistant.newConversation')}
            </Button>
          ) : null}
        </div>
      </div>

      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label={t('assistant.title')}
        // In the panel only the log scrolls, and an answer has nothing focusable to scroll it with the keyboard.
        tabIndex={layout === 'panel' ? 0 : undefined}
        className={cn(
          'space-y-3 rounded-lg bg-zinc-50 p-3 ring-1 ring-zinc-200 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-zinc-950/60 dark:ring-zinc-800',
          layout === 'panel' && 'min-h-0 flex-1 overflow-y-auto',
        )}
      >
        {entries.length === 0 ? (
          <div className="space-y-3">
            <p className="text-zinc-700 dark:text-zinc-300">{t('assistant.intro')}</p>
            <div className="flex flex-col items-start gap-2">
              {SUGGESTIONS.map((key) => (
                <Button
                  key={key}
                  size="sm"
                  disabled={exhausted}
                  className="h-auto min-h-10 py-2 text-left whitespace-normal sm:min-h-8"
                  onClick={() => void send(t(`assistant.suggestions.${key}`))}
                >
                  {t(`assistant.suggestions.${key}`)}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          entries.map((entry, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: messages are only appended and never reordered
            <Message key={index} entry={entry} onOpenModule={onOpenModule} />
          ))
        )}
        {sending ? <LoadingText>{t('assistant.thinking')}</LoadingText> : null}
        <div ref={endRef} aria-hidden className="scroll-mb-48" />
      </div>

      <ConfirmDialog
        open={confirmNew}
        onOpenChange={setConfirmNew}
        title={t('assistant.newConversationTitle')}
        description={t('assistant.newConversationBody')}
        confirmLabel={t('assistant.newConversationConfirm')}
        onConfirm={startOver}
      />

      <div
        className={cn(
          'flex flex-col gap-3',
          // Sticks to the top edge of the bottom bar (3.5rem buttons, 1px border, safe area).
          layout === 'page' &&
            'sticky bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95',
        )}
      >
        {error ? (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {error === 'quota' ? t('assistant.quota', { limit: status.dailyLimit }) : t(`assistant.${error}`)}
          </p>
        ) : exhausted ? (
          <p role="status" className="text-zinc-700 dark:text-zinc-300">
            {t('assistant.quota', { limit: status.dailyLimit })}
          </p>
        ) : null}

        <form onSubmit={submit} className="flex items-end gap-2">
          <label htmlFor={inputId} className="sr-only">
            {t('assistant.inputLabel')}
          </label>
          <textarea
            id={inputId}
            rows={2}
            maxLength={MAX_LENGTH}
            value={draft}
            disabled={exhausted}
            placeholder={t('assistant.placeholder')}
            onChange={(event) => setDraft(user.id, planId, event.target.value)}
            onKeyDown={onKeyDown}
            className="min-h-11 flex-1 resize-none rounded-lg bg-white px-3 py-2 text-base ring-1 ring-zinc-300 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 sm:text-sm dark:bg-zinc-950 dark:ring-zinc-700"
          />
          <Button
            type="submit"
            variant="primary"
            loading={sending}
            disabled={exhausted || draft.trim() === ''}
          >
            <Send aria-hidden className="size-4" />
            {t('assistant.send')}
          </Button>
        </form>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('assistant.disclaimer')}</p>
      </div>
    </div>
  )
}
