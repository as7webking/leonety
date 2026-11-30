'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { LOCALE_COOKIE, defaultLocale, normalizeLocale, type Locale } from '@/lib/i18n-shared'

type Dictionary = Record<string, string>

interface I18nContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: string) => string
}

const I18nContext = createContext<I18nContextValue | undefined>(undefined)
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365
const warnedMissingKeys = new Set<string>()

function humanizeMissingKey(key: string) {
  return key
    .split('.')
    .pop()
    ?.replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || ''
}

export function I18nProvider({
  children,
  initialLocale = defaultLocale,
  initialDictionary,
  initialMissingKeys = [],
}: {
  children: React.ReactNode
  initialLocale?: Locale
  initialDictionary: Dictionary
  initialMissingKeys?: string[]
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale)
  const [dictionary, setDictionary] = useState<Dictionary>(initialDictionary)
  const [missingKeys, setMissingKeys] = useState(() => new Set(initialMissingKeys))
  const dictionaryCache = useRef(new Map<Locale, { dictionary: Dictionary; missingKeys: string[] }>([
    [initialLocale, { dictionary: initialDictionary, missingKeys: initialMissingKeys }],
  ]))
  const localeRequestVersion = useRef(0)
  const localeRequestController = useRef<AbortController | null>(null)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const applyLocale = useCallback((nextLocale: Locale, nextDictionary: Dictionary, nextMissingKeys: string[]) => {
    setDictionary(nextDictionary)
    setMissingKeys(new Set(nextMissingKeys))
    setLocaleState(nextLocale)
    document.cookie = `${LOCALE_COOKIE}=${nextLocale}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`
  }, [])

  const setLocale = useCallback((nextLocale: Locale) => {
    const normalizedLocale = normalizeLocale(nextLocale)
    const version = ++localeRequestVersion.current
    localeRequestController.current?.abort()
    const cached = dictionaryCache.current.get(normalizedLocale)
    if (cached) {
      localeRequestController.current = null
      applyLocale(normalizedLocale, cached.dictionary, cached.missingKeys)
      return
    }

    const controller = new AbortController()
    localeRequestController.current = controller
    void fetch(`/api/i18n?locale=${encodeURIComponent(normalizedLocale)}`, {
      cache: 'force-cache',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('translation_unavailable')
        return response.json() as Promise<{ locale: Locale; dictionary: Dictionary; missingKeys: string[] }>
      })
      .then((result) => {
        if (version !== localeRequestVersion.current || result.locale !== normalizedLocale) return
        if (
          !result.dictionary ||
          typeof result.dictionary !== 'object' ||
          Array.isArray(result.dictionary) ||
          !Object.values(result.dictionary).every((value) => typeof value === 'string') ||
          !Array.isArray(result.missingKeys) ||
          !result.missingKeys.every((key) => typeof key === 'string')
        ) {
          throw new Error('invalid_translation_dictionary')
        }
        dictionaryCache.current.set(normalizedLocale, { dictionary: result.dictionary, missingKeys: result.missingKeys })
        localeRequestController.current = null
        applyLocale(normalizedLocale, result.dictionary, result.missingKeys)
      })
      .catch(() => {
        if (version !== localeRequestVersion.current) return
        localeRequestController.current = null
        if (process.env.NODE_ENV !== 'production') console.warn(`[i18n] Could not load locale "${normalizedLocale}".`)
      })
  }, [applyLocale])

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    setLocale,
    t: (key: string) => {
      const translatedValue = dictionary[key]

      if (process.env.NODE_ENV !== 'production' && missingKeys.has(key)) {
        const warningKey = `${locale}:${key}`
        if (!warnedMissingKeys.has(warningKey)) {
          warnedMissingKeys.add(warningKey)
          console.warn(`[i18n] Missing translation key "${key}" for locale "${locale}". Falling back to English.`)
        }
      }

      return translatedValue || humanizeMissingKey(key)
    },
  }), [dictionary, locale, missingKeys, setLocale])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const context = useContext(I18nContext)

  if (!context) {
    throw new Error('useI18n must be used within I18nProvider')
  }

  return context
}
