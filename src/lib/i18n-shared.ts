export const locales = ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const

export type Locale = typeof locales[number]

export const defaultLocale: Locale = 'en'

export const LOCALE_COOKIE = 'leonety-locale'

export const intlLocaleMap: Record<Locale, string> = {
  en: 'en-US',
  de: 'de-DE',
  ru: 'ru-RU',
  tr: 'tr-TR',
  uk: 'uk-UA',
  pl: 'pl-PL',
  fr: 'fr-FR',
}

export function normalizeLocale(locale: string | null | undefined): Locale {
  if (locale === 'ua') return 'uk'
  return locales.includes(locale as Locale) ? (locale as Locale) : defaultLocale
}

export function resolveLocaleFromAcceptLanguage(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return defaultLocale

  const requestedLocales = acceptLanguage
    .split(',')
    .map((part) => {
      const [tag, quality = 'q=1'] = part.trim().split(';')
      const q = Number(quality.replace(/^q=/, ''))
      return {
        tag: tag.toLowerCase(),
        quality: Number.isFinite(q) ? q : 1,
      }
    })
    .filter((entry) => entry.tag)
    .sort((left, right) => right.quality - left.quality)

  for (const { tag } of requestedLocales) {
    const language = tag.split('-')[0]
    if (language === 'ua') return 'uk'
    if (locales.includes(language as Locale)) return language as Locale
  }

  return defaultLocale
}

export function getIntlLocale(locale: Locale) {
  return intlLocaleMap[locale] ?? intlLocaleMap[defaultLocale]
}
