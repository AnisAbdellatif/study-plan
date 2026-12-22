import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { guestStore } from '../store/guest-store.ts'
import { detectLocale, intlLocale, isLocale, LOCALE_STORAGE_KEY, LOCALES, type Locale } from './config.ts'
import { allNamespaces, defaultNS, namespacesFor } from './resources.ts'

const loaders = import.meta.glob<Record<string, never>>('./locales/*/*.ts')

// Every language and namespace is its own chunk; only the ones in use are downloaded.
const backend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, namespace, callback) {
    const load = loaders[`./locales/${language}/${namespace}.ts`]
    if (!load) return callback(new Error(`Missing messages ${language}/${namespace}`), null)
    load().then(
      (module) => callback(null, module[namespace]),
      (error: Error) => callback(error, null),
    )
  },
}

// Tests render without Suspense boundaries, so they load everything up front.
const inTest = import.meta.env.MODE === 'test'

await i18n
  .use(backend)
  .use(initReactI18next)
  .init({
    lng: detectLocale(),
    fallbackLng: false,
    supportedLngs: [...LOCALES],
    defaultNS,
    ns: namespacesFor(window.location.pathname, guestStore.getState().plan !== null),
    interpolation: { escapeValue: false },
    returnEmptyString: false,
    partialBundledLanguages: true,
  })
if (inTest) {
  await i18n.loadNamespaces(allNamespaces)
  await i18n.loadLanguages([...LOCALES])
}

function applyDocumentLanguage(language: string) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = language
  document.title = i18n.t('brand')
  document.querySelector('meta[name="description"]')?.setAttribute('content', i18n.t('description'))
}

applyDocumentLanguage(i18n.language)

/** The language being taken from the account, until it is shown. */
let adopting: Locale | null = null

/** Shows the account's language without remembering it as this browser's own choice. */
export function adoptLanguage(locale: Locale) {
  adopting = locale
  return i18n.changeLanguage(locale)
}

// Only an explicit change is remembered; until then the browser language decides.
i18n.on('languageChanged', (language) => {
  applyDocumentLanguage(language)
  const adopted = language === adopting
  adopting = null
  if (adopted) return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, language)
  } catch {
    // Without storage the choice lasts until the page is reloaded.
  }
})

export const currentLocale = (): Locale => (isLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'de')

export const currentIntlLocale = (): string => intlLocale(currentLocale())

export default i18n
