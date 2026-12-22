import { useTranslation } from 'react-i18next'
import { Button } from '../components/ui/button.tsx'

/** A failed request of an admin section, with a button that sends it again. */
export function LoadError({ children, onRetry }: { children: string; onRetry: () => void }) {
  const { t } = useTranslation('auth')
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-700 dark:text-red-400">
      <p>{children}</p>
      <Button
        size="sm"
        onClick={(event) => {
          // This button goes away, so focus moves to its section, which is named by its heading.
          const section = event.currentTarget.closest('section')
          section?.setAttribute('tabindex', '-1')
          section?.focus()
          onRetry()
        }}
      >
        {t('account.plan.retry')}
      </Button>
    </div>
  )
}
