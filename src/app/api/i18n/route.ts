import { NextResponse } from 'next/server'
import { dictionaries, missingTranslationKeys } from '@/lib/i18n'
import { normalizeLocale } from '@/lib/i18n-shared'

export function GET(request: Request) {
  const locale = normalizeLocale(new URL(request.url).searchParams.get('locale'))
  return NextResponse.json({
    locale,
    dictionary: dictionaries[locale],
    missingKeys: missingTranslationKeys[locale],
  }, {
    headers: { 'Cache-Control': 'public, max-age=3600' },
  })
}
