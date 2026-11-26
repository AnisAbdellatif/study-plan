import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

/** Sets the tab title to "<title> · <app name>" while the component is mounted; a full title is used as it is. */
export function useDocumentTitle(title: string, { full = false } = {}): void {
  const { t } = useTranslation()
  const text = full ? title : t('pageTitle', { page: title, brand: t('brand') })
  useEffect(() => {
    const previous = document.title
    document.title = text
    return () => {
      document.title = previous
    }
  }, [text])
}
