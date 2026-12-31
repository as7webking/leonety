'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase-client'
import { formatCurrency, type CurrencySymbolPosition } from '@/lib/currency'
import {
  DEFAULT_CURRENCY_SYMBOL_POSITION,
  readCurrencySymbolPosition,
  writeCurrencySymbolPosition,
} from '@/lib/currency-position'

interface CurrencyFormatContextValue {
  position: CurrencySymbolPosition
  setPosition: (position: CurrencySymbolPosition) => void
  format: (amount: number, currency: string, locale?: string) => string
}

const CurrencyFormatContext = createContext<CurrencyFormatContextValue | null>(null)

export function CurrencyFormatProvider({ children }: { children: React.ReactNode }) {
  const [supabase] = useState(() => createClient())
  const [userId, setUserId] = useState<string | null>(null)
  const [position, setPositionState] = useState<CurrencySymbolPosition>(DEFAULT_CURRENCY_SYMBOL_POSITION)
  const resolveUser = useCallback((nextUserId: string | null) => {
    setUserId(nextUserId)
    let nextPosition = DEFAULT_CURRENCY_SYMBOL_POSITION
    if (nextUserId) {
      try {
        nextPosition = readCurrencySymbolPosition(window.localStorage, nextUserId)
      } catch {
        nextPosition = DEFAULT_CURRENCY_SYMBOL_POSITION
      }
    }
    setPositionState(nextPosition)
  }, [])

  useEffect(() => {
    // INITIAL_SESSION also supplies the preference key without re-entering the Auth lock.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      resolveUser(session?.user.id ?? null)
    })
    return () => {
      subscription.unsubscribe()
    }
  }, [resolveUser, supabase])

  const setPosition = useCallback((next: CurrencySymbolPosition) => {
    setPositionState(next)
    if (userId) {
      try {
        writeCurrencySymbolPosition(window.localStorage, userId, next)
      } catch {
        // Keep the preference active for this session when browser storage is unavailable.
      }
    }
  }, [userId])

  const format = useCallback((amount: number, currency: string, locale?: string) =>
    formatCurrency(amount, currency, locale, position), [position])

  const value = useMemo(() => ({ position, setPosition, format }), [position, setPosition, format])
  return <CurrencyFormatContext.Provider value={value}>{children}</CurrencyFormatContext.Provider>
}

export function useCurrencyFormat() {
  const context = useContext(CurrencyFormatContext)
  if (!context) throw new Error('useCurrencyFormat must be used within CurrencyFormatProvider')
  return context
}
