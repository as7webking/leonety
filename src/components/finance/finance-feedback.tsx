'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, TriangleAlert } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import { validateSignedAmountInput } from '@/lib/transaction-utils'

type Notice = { workspace?: string; success: string; warning: string }

export function useFinanceFeedback(workspace?: string) {
  const [notice, setNotice] = useState<Notice>()
  const notify = useCallback((success: string, ...warnings: string[]) => {
    setNotice({ workspace, success, warning: warnings.filter(Boolean).join(' ') })
  }, [workspace])

  useEffect(() => {
    if (!notice?.success) return
    // Only the acknowledgement expires, not missing rates or unsaved fields.
    const timer = window.setTimeout(() => {
      setNotice(current => current === notice ? { ...notice, success: '' } : current)
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  return [notice?.workspace === workspace ? notice : undefined, notify] as const
}

export function FinanceFeedback({ notice, error }: { notice?: Notice; error?: string }) {
  return (
    <>
      <div role="status" className="flex items-start gap-2 text-sm text-green-800 not-empty:mb-2">
        {notice?.success && <><CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />{notice.success}</>}
      </div>
      {notice?.warning && (
        <p role="alert" className="mb-2 flex items-start gap-2 text-sm text-amber-900">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />{notice.warning}
        </p>
      )}
      {error && <p role="alert" className="mb-2 break-words border-l-2 border-red-600 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    </>
  )
}

export function useRecordValidation() {
  const { t } = useI18n()
  const [invalid, setInvalid] = useState<{ field: string; message: string }>()
  function parseAmount(value: string) {
    try {
      return validateSignedAmountInput(value, {
        required: t('transactions.amountRequired'),
        invalid: t('transactions.amountInvalid'),
        nonZero: t('transactions.amountNonZero'),
      })
    } catch (error) {
      setInvalid({ field: 'amount', message: error instanceof Error ? error.message : t('transactions.amountInvalid') })
      return null
    }
  }
  function fieldProps(field: string) {
    if (invalid?.field !== field) return {}
    return { 'aria-invalid': true, 'aria-describedby': 'record-' + field + '-error', onInput: () => setInvalid(undefined) }
  }
  function fieldError(field: string) {
    return invalid?.field === field && (
      <span id={'record-' + field + '-error'} role="alert" className="block text-sm text-red-700">{invalid.message}</span>
    )
  }
  return { parseAmount, setInvalid, fieldProps, fieldError }
}
