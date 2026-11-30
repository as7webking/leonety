'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase-client'
import { clearOfflineDataForUser } from '@/lib/offline-drafts'
import { useCompany } from '@/contexts/company-context'
import { profileUpdateSchema, formatValidationError } from '@/lib/validations'
import { useAccountAccess } from '@/hooks/use-account-access'
import { formatCategoryLabel, formatMonthLabel } from '@/lib/category-labels'
import { loadCompanyBranding } from '@/lib/company-branding'
import { currencyOptions, normalizeCurrencyCode, type CurrencySymbolPosition } from '@/lib/currency'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { getIntlLocale } from '@/lib/i18n-shared'
import { addDaysToDateOnly, formatDateOnlyInput } from '@/lib/date-only'
import { useKassenbuchPrintOrderPreference } from '@/hooks/use-kassenbuch-print-order'
import type { KassenbuchPrintOrder } from '@/lib/kassenbuch-presentation'
import { LanguageSwitcher } from '@/components/language-switcher'
import { AppSelect } from '@/components/app-select'
import { useI18n } from '@/contexts/i18n-context'
import { LoadingSkeleton, PageContainer, PageHeader } from '@/components'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { User, Mail, DollarSign, LogOut, Users } from 'lucide-react'

interface UserProfile {
  id: string
  profile_number?: number | null
  email: string
  full_name: string
  currency: string
  created_at: string
}

interface ManagedProfile {
  id: string
  email: string
  full_name: string
  created_at: string
  workspaceCount: number
  workspaceNames: string[]
  isAdmin: boolean
  isPro: boolean
  plan: 'free' | 'starter' | 'pro' | 'business'
  subscriptionEndsAt: string | null
  subscriptionSource: 'default' | 'manual' | 'payment'
  subscriptionStatus: 'trialing' | 'active' | 'past_due' | 'paused' | 'cancelled' | 'expired'
  trialEndsAt: string | null
  trialProvider: 'stripe' | 'paddle' | null
  emailConfirmed: boolean
  isDeactivated: boolean
  lastSignInAt: string | null
}

interface UpgradeRequest {
  id: string
  user_id: string
  company_id: string
  requested_plan: 'pro'
  status: 'pending' | 'approved' | 'rejected'
  message: string | null
  created_at: string
  company_name?: string
  user_email?: string
}

interface PrintableTransaction {
  id: string
  type: 'Income' | 'Expense'
  date: string
  description: string
  category: string
  amount: number
  currency: string
  workspace_amount?: number | string | null
  workspace_currency?: string | null
}

export default function ProfilePage() {
  const { format: formatCurrency, position: currencySymbolPosition, setPosition: setCurrencySymbolPosition } = useCurrencyFormat()
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [workspaceLogo, setWorkspaceLogo] = useState('')
  const [workspaceAddress, setWorkspaceAddress] = useState('')
  const [message, setMessage] = useState('')
  const [managedProfiles, setManagedProfiles] = useState<ManagedProfile[]>([])
  const [upgradeRequests, setUpgradeRequests] = useState<UpgradeRequest[]>([])
  const [adminLoading, setAdminLoading] = useState(false)
  const [adminError, setAdminError] = useState('')
  const [billingAction, setBillingAction] = useState<'cancel' | 'portal' | null>(null)
  const [monthsByProfile, setMonthsByProfile] = useState<Record<string, number>>({})
  const [trialEndByProfile, setTrialEndByProfile] = useState<Record<string, string>>({})
  const [groupReportsByMonth, setGroupReportsByMonth] = useState(false)
  const [reportFromDate, setReportFromDate] = useState(() => {
    const date = new Date()
    date.setDate(1)
    return formatDateOnlyInput(date)
  })
  const [reportToDate, setReportToDate] = useState(() => formatDateOnlyInput())
  const [printTransactions, setPrintTransactions] = useState<PrintableTransaction[]>([])
  const [includeCategoryInPrint, setIncludeCategoryInPrint] = useState(true)
  const [kassenbuchPrintOrder, setKassenbuchPrintOrder] = useKassenbuchPrintOrderPreference()
  const [invoiceNumberFormat, setInvoiceNumberFormat] = useState<'yy-seq' | 'yyyy-seq'>('yy-seq')
  const [invoiceNumberDigits, setInvoiceNumberDigits] = useState('3')
  const [invoiceNumberPrefix, setInvoiceNumberPrefix] = useState('')
  const [invoiceNumberSeparator, setInvoiceNumberSeparator] = useState('-')
  const [invoiceNumberNext, setInvoiceNumberNext] = useState('1')
  const [invoiceNumberResetAnnually, setInvoiceNumberResetAnnually] = useState(true)
  const [isPreparingPrint, setIsPreparingPrint] = useState(false)
  const router = useRouter()
  const [supabase] = useState(() => createClient())
  const { currentCompany } = useCompany()
  const { accountAccess, refreshAccountAccess } = useAccountAccess(profile?.email)
  const { locale, t } = useI18n()
  const planLabel = t(`billing.status.${accountAccess.plan}`)
  const billingStatusLabel = accountAccess.status ? t(`billing.status.${accountAccess.status}`) : t('billing.status.free')
  const billingSourceLabel = t(`billing.source.${accountAccess.overrideSource}`)
  const formatBillingDate = (value: string | null | undefined) => value
    ? new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' }).format(new Date(value))
    : '-'
  const invoicePreviewYear = invoiceNumberFormat === 'yyyy-seq'
    ? String(new Date().getFullYear())
    : String(new Date().getFullYear()).slice(-2)
  const invoicePreviewNumber = String(Math.max(1, Number(invoiceNumberNext) || 1)).padStart(Math.max(2, Number(invoiceNumberDigits) || 3), '0')
  const invoicePreview = [invoiceNumberPrefix, invoicePreviewYear, invoicePreviewNumber]
    .filter(Boolean)
    .join(invoiceNumberSeparator || '-')

  const handleCancelSubscription = async () => {
    if (!currentCompany) {
      setMessage(t('billing.workspaceRequired'))
      return
    }

    const confirmed = window.confirm(t('billing.cancelConfirm'))
    if (!confirmed) return

    setBillingAction('cancel')
    setMessage('')

    try {
      const response = await fetch('/api/billing/subscription/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: currentCompany.id }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || t('billing.cancelFailed'))
      }

      setMessage(
        data.currentPeriodEnd
          ? t('billing.cancelScheduledWithDate').replace('{date}', formatBillingDate(data.currentPeriodEnd))
          : t('billing.cancelScheduled')
      )
      await refreshAccountAccess()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('billing.cancelFailed'))
    } finally {
      setBillingAction(null)
    }
  }

  const handleManageSubscription = async () => {
    if (!currentCompany) {
      setMessage(t('billing.workspaceRequired'))
      return
    }

    setBillingAction('portal')
    setMessage('')

    try {
      const response = await fetch('/api/billing/subscription/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: currentCompany.id }),
      })
      const data = await response.json()

      if (!response.ok || !data.url) {
        throw new Error(data.error || t('billing.portalFailed'))
      }

      window.location.assign(data.url)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('billing.portalFailed'))
      setBillingAction(null)
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setGroupReportsByMonth(window.localStorage.getItem('leonety-group-reports-by-month') === 'true')
      setIncludeCategoryInPrint(window.localStorage.getItem('leonety-include-category-in-print') !== 'false')
      setInvoiceNumberFormat(window.localStorage.getItem('leonety-invoice-number-format') === 'yyyy-seq' ? 'yyyy-seq' : 'yy-seq')
      setInvoiceNumberDigits(window.localStorage.getItem('leonety-invoice-number-digits') ?? '3')
      setInvoiceNumberPrefix(window.localStorage.getItem('leonety-invoice-number-prefix') ?? '')
      setInvoiceNumberSeparator(window.localStorage.getItem('leonety-invoice-number-separator') ?? '-')
      setInvoiceNumberNext(window.localStorage.getItem('leonety-invoice-number-next') ?? '1')
      setInvoiceNumberResetAnnually(window.localStorage.getItem('leonety-invoice-number-reset-annually') !== 'false')
    }, 0)

    return () => window.clearTimeout(timer)
  }, [])

  const handleGroupReportsChange = (checked: boolean) => {
    setGroupReportsByMonth(checked)
    window.localStorage.setItem('leonety-group-reports-by-month', String(checked))
  }

  const handleIncludeCategoryInPrintChange = (checked: boolean) => {
    setIncludeCategoryInPrint(checked)
    window.localStorage.setItem('leonety-include-category-in-print', String(checked))
  }

  const handleKassenbuchPrintOrderChange = (value: string) => {
    setKassenbuchPrintOrder(value as KassenbuchPrintOrder)
  }

  const handleInvoiceNumberFormatChange = (value: 'yy-seq' | 'yyyy-seq') => {
    setInvoiceNumberFormat(value)
    window.localStorage.setItem('leonety-invoice-number-format', value)
  }

  const handleInvoiceNumberDigitsChange = (value: string) => {
    setInvoiceNumberDigits(value)
    window.localStorage.setItem('leonety-invoice-number-digits', value)
  }

  const handleInvoiceNumberPrefixChange = (value: string) => {
    const normalized = value.trim().slice(0, 12).replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
    setInvoiceNumberPrefix(normalized)
    window.localStorage.setItem('leonety-invoice-number-prefix', normalized)
  }

  const handleInvoiceNumberSeparatorChange = (value: string) => {
    const normalized = ['-', '/', '.'].includes(value) ? value : '-'
    setInvoiceNumberSeparator(normalized)
    window.localStorage.setItem('leonety-invoice-number-separator', normalized)
  }

  const handleInvoiceNumberNextChange = (value: string) => {
    const normalized = String(Math.max(1, Number(value) || 1))
    setInvoiceNumberNext(normalized)
    window.localStorage.setItem('leonety-invoice-number-next', normalized)
  }

  const handleInvoiceNumberResetAnnuallyChange = (checked: boolean) => {
    setInvoiceNumberResetAnnually(checked)
    window.localStorage.setItem('leonety-invoice-number-reset-annually', String(checked))
  }

  useEffect(() => {
    const handleAfterPrint = () => setIsPreparingPrint(false)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => window.removeEventListener('afterprint', handleAfterPrint)
  }, [])

  useEffect(() => {
    const loadProfile = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
          router.push('/login')
          return
        }

        const { data, error } = await supabase
          .from('profiles')
          .select('id, email, full_name, currency, created_at')
          .eq('id', user.id)
          .single()

        if (error) throw error

        const { data: numberData } = await supabase
          .from('profiles')
          .select('profile_number')
          .eq('id', user.id)
          .maybeSingle()

        setProfile({ ...data, profile_number: numberData?.profile_number ?? null })
        setFullName(data.full_name)
        setCurrency(normalizeCurrencyCode(data.currency))
        setPhone(typeof user.user_metadata?.phone === 'string' ? user.user_metadata.phone : '')
      } catch {
        setMessage(t('profile.loadFailed'))
      } finally {
        setLoading(false)
      }
    }

    loadProfile()
  }, [supabase, router, t])

  useEffect(() => {
    if (currentCompany) {
      const branding = loadCompanyBranding(currentCompany.id)
      setWorkspaceLogo(branding.logo)
      setWorkspaceAddress(branding.address)
    }
  }, [currentCompany])

  useEffect(() => {
    if (!accountAccess.isAdmin) return

    let active = true

    const loadManagedProfiles = async () => {
      setAdminLoading(true)
      setAdminError('')

      try {
        const response = await fetch('/api/admin/access', { cache: 'no-store' })
        const data = await response.json()
        if (!response.ok) {
          throw new Error(data.error || t('profile.adminLoadFailed'))
        }
        if (active) {
          setManagedProfiles(data.profiles ?? [])
          setUpgradeRequests(data.upgradeRequests ?? [])
        }
      } catch (error) {
        if (active) {
          setAdminError(error instanceof Error ? error.message : t('profile.adminLoadFailed'))
        }
      } finally {
        if (active) {
          setAdminLoading(false)
        }
      }
    }

    void loadManagedProfiles()

    return () => {
      active = false
    }
  }, [accountAccess.isAdmin, t])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setMessage('')

    try {
      const validationResult = profileUpdateSchema.safeParse({
        full_name: fullName,
        currency: currency,
      })

      if (!validationResult.success) {
        setMessage(formatValidationError(validationResult.error))
        return
      }

      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error(t('profile.notAuthenticated'))

      const { error } = await supabase
        .from('profiles')
        .update({
          full_name: fullName,
          currency: currency,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id)

      if (error) throw error

      const { error: authUpdateError } = await supabase.auth.updateUser({
        data: { phone: phone.trim() || null },
      })
      if (authUpdateError) throw authUpdateError

      setMessage(t('profile.updateSucceeded'))
      setProfile(prev => prev ? {
        ...prev,
        full_name: fullName,
        currency: currency,
      } : null)

      setTimeout(() => setMessage(''), 3000)
    } catch (error) {
      if (error instanceof Error) {
        setMessage(error.message)
      } else {
        setMessage(t('profile.updateFailed'))
      }
    } finally {
      setIsSaving(false)
    }
  }

  const handleLogout = async () => {
    try {
      const { data } = await supabase.auth.getUser()
      if (data.user) await clearOfflineDataForUser(data.user.id).catch(() => undefined)
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      router.replace('/login')
    } catch {
      setMessage(t('auth.signOutFailed'))
    }
  }

  const handleAccessUpdate = async (
    targetUserId: string,
    makeAdmin: boolean,
    makePro: boolean,
    deactivateAccount?: boolean,
    noExpiry?: boolean,
    upgradeRequestId?: string,
    upgradeRequestStatus?: 'approved' | 'rejected'
  ) => {
    setAdminLoading(true)
    setMessage('')
    setAdminError('')

    try {
      const response = await fetch('/api/admin/access', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          targetUserId,
          makeAdmin,
          makePro,
          deactivateAccount,
          noExpiry,
          upgradeRequestId,
          upgradeRequestStatus,
          monthsPaid: monthsByProfile[targetUserId] ?? 1,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || t('profile.accessUpdateFailed'))
      }

      setManagedProfiles(data.profiles ?? [])
      setUpgradeRequests(data.upgradeRequests ?? [])
      setMessage(t('profile.accessUpdateSucceeded'))
      setTimeout(() => setMessage(''), 3000)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('profile.accessUpdateFailed'))
    } finally {
      setAdminLoading(false)
    }
  }

  const handleUpgradeRequestReview = async (request: UpgradeRequest, status: 'approved' | 'rejected') => {
    setAdminLoading(true)
    setMessage('')
    setAdminError('')

    try {
      const response = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: request.user_id,
          ...(status === 'approved' ? { makePro: true, noExpiry: true } : {}),
          noExpiry: status === 'approved',
          upgradeRequestId: request.id,
          upgradeRequestStatus: status,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || t('profile.upgradeRequestFailed'))
      }

      setManagedProfiles(data.profiles ?? [])
      setUpgradeRequests(data.upgradeRequests ?? [])
      setMessage(status === 'approved' ? t('profile.upgradeRequestApproved') : t('profile.upgradeRequestRejected'))
      setTimeout(() => setMessage(''), 3000)
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : t('profile.upgradeRequestFailed'))
    } finally {
      setAdminLoading(false)
    }
  }

  const handleAdminEmailAction = async (managedProfile: ManagedProfile, action: 'confirm_email' | 'resend_confirmation') => {
    if (action === 'confirm_email') {
      const confirmed = window.confirm(t('profile.confirmEmailWarning'))
      if (!confirmed) return
    }

    setAdminLoading(true)
    setMessage('')
    setAdminError('')

    try {
      const response = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: managedProfile.id,
          adminEmailAction: action,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || t('profile.adminEmailActionFailed'))
      }

      setManagedProfiles(data.profiles ?? [])
      setUpgradeRequests(data.upgradeRequests ?? [])
      setMessage(action === 'confirm_email' ? t('profile.emailConfirmedManually') : t('profile.confirmationResent'))
      if (data.auditEventRecorded === false) {
        setAdminError(t('profile.adminAuditMissing'))
      }
      setTimeout(() => setMessage(''), 3000)
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : t('profile.adminEmailActionFailed'))
    } finally {
      setAdminLoading(false)
    }
  }

  const handleTrialEndUpdate = async (managedProfile: ManagedProfile) => {
    const trialEndsAt = trialEndByProfile[managedProfile.id] ?? managedProfile.trialEndsAt?.slice(0, 10) ?? ''
    if (!trialEndsAt) return

    setAdminLoading(true)
    setMessage('')
    setAdminError('')

    try {
      const response = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: managedProfile.id, trialEndsAt }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(t('profile.trialUpdateFailed'))

      setManagedProfiles(data.profiles ?? [])
      setUpgradeRequests(data.upgradeRequests ?? [])
      setMessage(t('profile.trialUpdated'))
      if (data.auditEventRecorded === false) setAdminError(t('profile.adminAuditMissing'))
      setTimeout(() => setMessage(''), 3000)
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : t('profile.trialUpdateFailed'))
    } finally {
      setAdminLoading(false)
    }
  }

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setMessage(t('profile.copySucceeded').replace('{label}', label))
      setTimeout(() => setMessage(''), 2000)
    } catch {
      setMessage(t('profile.copyFailed').replace('{label}', label.toLowerCase()))
    }
  }

  const getMonthsForProfile = (profileId: string) => monthsByProfile[profileId] ?? 1

  const setMonthsForProfile = (profileId: string, nextValue: number) => {
    setMonthsByProfile((prev) => ({
      ...prev,
      [profileId]: Math.max(1, nextValue),
    }))
  }

  const renderTransactionPrintAmount = (transaction: PrintableTransaction) => {
    const originalAmount = `${Number(transaction.amount).toFixed(2)} ${transaction.currency}`
    const baseCurrency = normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany?.currency ?? transaction.currency)

    if (normalizeCurrencyCode(transaction.currency) === baseCurrency) {
      return originalAmount
    }
    if (transaction.workspace_amount === null || transaction.workspace_amount === undefined) {
      return `${originalAmount} · ${t('currencySnapshot.noSnapshot')}`
    }
    return `${originalAmount} (${formatCurrency(Number(transaction.workspace_amount), baseCurrency)})`
  }

  const formatPrintTotals = (items: PrintableTransaction[]) => {
    const totals = items.reduce<Record<string, number>>((acc, item) => {
      const code = normalizeCurrencyCode(item.currency)
      acc[code] = (acc[code] ?? 0) + item.amount
      return acc
    }, {})
    return Object.entries(totals).map(([code, amount]) => formatCurrency(amount, code)).join(' · ')
      || formatCurrency(0, normalizeCurrencyCode(currentCompany?.currency ?? 'USD'))
  }

  const getPrintMonthKey = (date: string) => date.slice(0, 7)

  const printMonthGroups = printTransactions.reduce<Record<string, PrintableTransaction[]>>((groups, transaction) => {
    const key = getPrintMonthKey(transaction.date)
    return {
      ...groups,
      [key]: [...(groups[key] ?? []), transaction],
    }
  }, {})

  const sortedPrintMonthGroups = Object.entries(printMonthGroups).sort(([left], [right]) => left.localeCompare(right))

  const getReportTitle = () => {
    if (sortedPrintMonthGroups.length === 1) {
      return formatMonthLabel(sortedPrintMonthGroups[0][0], locale)
    }

    return `${reportFromDate || '...'} - ${reportToDate || '...'}`
  }

  const escapeHtml = (value: string | number) =>
    String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

  const renderCompactPrintTransaction = (transaction: PrintableTransaction) => (
    <div className="break-inside-avoid space-y-1">
      <div className="flex justify-between gap-3">
        <span className="font-medium">{transaction.description}</span>
        <span className="whitespace-nowrap text-right font-semibold">{renderTransactionPrintAmount(transaction)}</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        <span>{transaction.date}</span>
        {includeCategoryInPrint && <span>{formatCategoryLabel(transaction.category, t)}</span>}
      </div>
    </div>
  )

  const renderMonthlyPrintSection = (monthKey: string, transactions: PrintableTransaction[]) => {
    const incomeTransactions = transactions.filter((transaction) => transaction.type === 'Income')
    const expenseTransactions = transactions.filter((transaction) => transaction.type === 'Expense')
    const rowCount = Math.max(incomeTransactions.length, expenseTransactions.length)

    return (
      <section key={monthKey} className="mb-6 break-inside-avoid">
        <h2 className="mb-3 text-lg font-semibold capitalize">{formatMonthLabel(monthKey, locale)}</h2>
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr>
              <th className="w-1/2 border p-2 text-left">{t('income.title')}</th>
              <th className="w-1/2 border p-2 text-left">{t('expenses.title')}</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }).map((_, index) => (
              <tr key={`${monthKey}-${index}`}>
                <td className="border p-2 align-top">
                  {incomeTransactions[index] ? renderCompactPrintTransaction(incomeTransactions[index]) : null}
                </td>
                <td className="border p-2 align-top">
                  {expenseTransactions[index] ? renderCompactPrintTransaction(expenseTransactions[index]) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    )
  }

  const handlePrintTransactions = async () => {
    if (!currentCompany) {
      setMessage(t('profile.noWorkspaceSelected'))
      return
    }

    setIsPreparingPrint(true)
    setMessage('')

    try {
      if (!reportFromDate && !reportToDate) {
        setMessage(t('profile.selectReportDate'))
        setIsPreparingPrint(false)
        return
      }

      if (reportFromDate && reportToDate && reportFromDate > reportToDate) {
        setMessage(t('profile.invalidReportPeriod'))
        setIsPreparingPrint(false)
        return
      }

      const fetchReportRows = async (table: 'incomes' | 'expenses') => {
        const run = (includeSnapshot: boolean) => {
          let query = supabase.from(table).select(includeSnapshot
            ? 'id, date, description, category, amount, currency, workspace_amount, workspace_currency'
            : 'id, date, description, category, amount, currency').eq('company_id', currentCompany.id)
          if (reportFromDate) query = query.gte('date', reportFromDate)
          if (reportToDate) query = query.lte('date', reportToDate)
          return query.order('date', { ascending: true })
        }
        let result = await run(true)
        if (result.error && ['42703', 'PGRST204', 'PGRST205'].includes(result.error.code ?? '')) result = await run(false)
        return result
      }

      const [incomeRes, expenseRes] = await Promise.all([fetchReportRows('incomes'), fetchReportRows('expenses')])

      if (incomeRes.error) throw incomeRes.error
      if (expenseRes.error) throw expenseRes.error

      const transactions: PrintableTransaction[] = [
        ...((incomeRes.data ?? []) as unknown as Array<Omit<PrintableTransaction, 'type'>>).map((item) => ({
          ...item,
          type: 'Income' as const,
          amount: Number(item.amount),
        })),
        ...((expenseRes.data ?? []) as unknown as Array<Omit<PrintableTransaction, 'type'>>).map((item) => ({
          ...item,
          type: 'Expense' as const,
          amount: Number(item.amount),
        })),
      ].sort((left, right) => new Date(left.date).getTime() - new Date(right.date).getTime())

      if (transactions.length === 0) {
        setMessage(t('profile.noReportTransactions'))
        setIsPreparingPrint(false)
        return
      }

      setPrintTransactions(transactions)
      window.setTimeout(() => {
        const previousTitle = document.title
        document.title = ' '
        window.print()
        window.setTimeout(() => {
          document.title = previousTitle
        }, 500)
      }, 50)
    } catch (error) {
      setIsPreparingPrint(false)
      setMessage(error instanceof Error ? error.message : t('profile.reportPreparationFailed'))
    }
  }

  const buildWordReportHtml = () => {
    const sections = sortedPrintMonthGroups.map(([monthKey, transactions]) => {
      const incomeTransactions = transactions.filter((transaction) => transaction.type === 'Income')
      const expenseTransactions = transactions.filter((transaction) => transaction.type === 'Expense')
      const rowCount = Math.max(incomeTransactions.length, expenseTransactions.length)
      const rows = Array.from({ length: rowCount }).map((_, index) => {
        const renderCell = (transaction: PrintableTransaction | undefined) => {
          if (!transaction) return ''

          const category = includeCategoryInPrint
            ? `<div style="font-size:11px;color:#475569;">${escapeHtml(formatCategoryLabel(transaction.category, t))}</div>`
            : ''

          return `
            <strong>${escapeHtml(transaction.description)}</strong>
            <div>${escapeHtml(renderTransactionPrintAmount(transaction))}</div>
            <div style="font-size:11px;color:#475569;">${escapeHtml(transaction.date)}</div>
            ${category}
          `
        }

        return `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:8px;vertical-align:top;width:50%;">${renderCell(incomeTransactions[index])}</td>
            <td style="border:1px solid #cbd5e1;padding:8px;vertical-align:top;width:50%;">${renderCell(expenseTransactions[index])}</td>
          </tr>
        `
      }).join('')

      return `
        <h2 style="font-size:18px;margin:0 0 12px;text-transform:capitalize;">${escapeHtml(formatMonthLabel(monthKey, locale))}</h2>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
          <thead>
            <tr>
              <th style="border:1px solid #cbd5e1;padding:8px;text-align:left;width:50%;">${escapeHtml(t('income.title'))}</th>
              <th style="border:1px solid #cbd5e1;padding:8px;text-align:left;width:50%;">${escapeHtml(t('expenses.title'))}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `
    }).join('')

    return `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(t('profile.reportDocumentTitle'))}</title>
        </head>
        <body style="font-family:Arial,sans-serif;color:#0f172a;">
          <h1 style="font-size:22px;margin:0 0 16px;text-transform:capitalize;">${escapeHtml(getReportTitle())}</h1>
          ${sections}
        </body>
      </html>
    `
  }

  const handleDownloadTransactionsWord = () => {
    if (printTransactions.length === 0) {
      setMessage(t('profile.prepareReportFirst'))
      return
    }

    const blob = new Blob([buildWordReportHtml()], { type: 'application/msword;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `leonety-transactions-${formatDateOnlyInput()}.doc`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  if (loading) {
    return (
      <PageContainer>
        <PageHeader
          title={t('profile.title')}
          description={t('common.loadingDescription')}
        />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!profile) {
    return (
      <PageContainer>
        <PageHeader
          title={t('profile.title')}
          description={t('profile.accountInformationShort')}
        />
        <Card className="bg-red-50 border-red-200">
          <CardContent className="pt-6">
            <p className="text-red-700">{t('profile.loadFailed')}</p>
          </CardContent>
        </Card>
      </PageContainer>
    )
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('profile.title')}
        description={t('profile.description')}
      />

      {isPreparingPrint && printTransactions.length > 0 && (
        <div className="print-area hidden">
          <div className="mb-4 flex items-start gap-3">
            {workspaceLogo ? (
              <img src={workspaceLogo} alt={currentCompany?.name ?? 'Workspace'} className="h-12 w-12 object-contain" />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-md bg-slate-100 text-lg font-semibold text-slate-600">
                {(currentCompany?.name ?? 'L').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <h1 className="text-xl font-semibold">{currentCompany?.name ?? 'Workspace'}</h1>
              <p className="text-sm text-slate-600 capitalize">{getReportTitle()}</p>
              {workspaceAddress && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{workspaceAddress}</p>}
            </div>
          </div>
          {sortedPrintMonthGroups.map(([monthKey, transactions]) => renderMonthlyPrintSection(monthKey, transactions))}
          <div className="mt-4 grid gap-2 border-t pt-3 text-sm font-semibold sm:grid-cols-2">
            <p>
              {t('income.title')} {t('common.total').toLowerCase()}: {formatPrintTotals(printTransactions.filter((transaction) => transaction.type === 'Income'))}
            </p>
            <p className="sm:text-right">
              {t('expenses.title')} {t('common.total').toLowerCase()}: {formatPrintTotals(printTransactions.filter((transaction) => transaction.type === 'Expense'))}
            </p>
          </div>
        </div>
      )}

      <div className="grid w-full min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Profile Information Card */}
        <Card className="h-full overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5" />
              {t('profile.accountInformation')}
            </CardTitle>
            <CardDescription>{t('profile.accountInformationDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {message && (
                <div className={`p-3 rounded-md text-sm ${
                  message.includes('Error')
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-green-50 text-green-700 border border-green-200'
                }`}>
                  {message}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium mb-2">{t('profile.fullName')}</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder={t('auth.fullNamePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">{t('profile.phone')}</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="+49 ..."
                />
                <p className="mt-1 text-xs text-gray-500">{t('profile.phoneHint')}</p>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2 flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  {t('profile.emailAddress')}
                </label>
                <input
                  type="email"
                  value={profile.email}
                  disabled
                  className="w-full px-3 py-2 border border-gray-300 rounded-md bg-gray-50 text-gray-600 cursor-not-allowed"
                />
                <p className="text-xs text-gray-500 mt-1">
                  {t('profile.emailLocked')}
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2 flex items-center gap-2">
                  <DollarSign className="h-4 w-4" />
                  {t('profile.defaultCurrency')}
                </label>
                <AppSelect
                  value={currency}
                  onChange={(value) => setCurrency(normalizeCurrencyCode(value))}
                  options={currencyOptions.map((option) => ({ value: option.code, label: `${option.code} - ${option.label}` }))}
                />
              </div>

              <div className="pt-4 border-t">
                <Button
                  type="submit"
                  disabled={isSaving}
                  className="w-full"
                >
                  {isSaving ? t('profile.saving') : t('common.saveChanges')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="h-full overflow-hidden">
          <CardHeader>
            <CardTitle>{t('settings.workspaceTitle')}</CardTitle>
            <CardDescription>{t('settings.workspaceDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" variant="outline" onClick={() => router.push('/app/settings')}>
              {t('nav.settings')}
            </Button>
          </CardContent>
        </Card>

        {/* Account Details */}
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('profile.accountDetails')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex min-w-0 flex-col gap-2 border-b py-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-gray-600">{t('profile.language')}</span>
              <LanguageSwitcher />
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 border-b py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-center">
              <div className="min-w-0">
                <span className="text-sm text-gray-600">{t('profile.currencySymbolPosition')}</span>
                <p className="text-xs text-gray-500">{t('profile.currencySymbolPositionDescription')}</p>
              </div>
              <AppSelect
                value={currencySymbolPosition}
                onChange={(value) => setCurrencySymbolPosition(value as CurrencySymbolPosition)}
                ariaLabel={t('profile.currencySymbolPosition')}
                options={(['automatic', 'before', 'after'] as const).map((position) => ({
                  value: position,
                  label: t(`profile.currencySymbol.${position}`),
                }))}
              />
            </div>
            <div className="flex min-w-0 items-start justify-between gap-4 border-b py-2">
              <div className="min-w-0">
                <span className="text-sm text-gray-600">{t('profile.reportSettings')}</span>
                <p className="text-xs text-gray-500">{t('profile.groupReportsByMonth')}</p>
              </div>
              <input
                type="checkbox"
                checked={groupReportsByMonth}
                onChange={(event) => handleGroupReportsChange(event.target.checked)}
                className="h-4 w-4"
                aria-label={t('profile.groupReportsByMonth')}
              />
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 border-b py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-center">
              <div className="min-w-0">
                <span className="text-sm text-gray-600">{t('kassenbuch.preferredOrdering')}</span>
                <p className="text-xs text-gray-500">{t('kassenbuch.preferenceHint')}</p>
              </div>
              <AppSelect
                value={kassenbuchPrintOrder}
                onChange={handleKassenbuchPrintOrderChange}
                ariaLabel={t('kassenbuch.preferredOrdering')}
                options={(['chronological', 'income-first', 'expenses-first', 'custom'] as const).map((order) => ({
                  value: order,
                  label: t(`kassenbuch.order.${order}`),
                }))}
              />
            </div>
            <div className="space-y-3 border-b py-2">
              <div>
                <span className="text-sm text-gray-600">{t('profile.invoiceNumberSettings')}</span>
                <p className="text-xs text-gray-500">{t('profile.invoiceNumberSettingsDescription')}</p>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 [&>label]:min-w-0">
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-slate-500">{t('profile.invoiceNumberFormat')}</span>
                  <AppSelect
                    value={invoiceNumberFormat}
                    onChange={(value) => handleInvoiceNumberFormatChange(value as 'yy-seq' | 'yyyy-seq')}
                    options={[
                      { value: 'yy-seq', label: '26-001' },
                      { value: 'yyyy-seq', label: '2026-001' },
                    ]}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-slate-500">{t('profile.invoiceNumberPrefix')}</span>
                  <input
                    value={invoiceNumberPrefix}
                    onChange={(event) => handleInvoiceNumberPrefixChange(event.target.value)}
                    className="w-full rounded-md border px-3 py-2 text-sm"
                    placeholder={t('profile.invoiceNumberPrefixPlaceholder')}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-slate-500">{t('profile.invoiceNumberSeparator')}</span>
                  <AppSelect
                    value={invoiceNumberSeparator}
                    onChange={handleInvoiceNumberSeparatorChange}
                    options={[
                      { value: '-', label: '-' },
                      { value: '/', label: '/' },
                      { value: '.', label: '.' },
                    ]}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-slate-500">{t('profile.invoiceNumberDigits')}</span>
                  <AppSelect
                    value={invoiceNumberDigits}
                    onChange={handleInvoiceNumberDigitsChange}
                    options={[
                      { value: '3', label: '001' },
                      { value: '4', label: '0001' },
                      { value: '5', label: '00001' },
                    ]}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-slate-500">{t('profile.invoiceNumberNext')}</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={invoiceNumberNext}
                    onChange={(event) => handleInvoiceNumberNextChange(event.target.value)}
                    className="w-full rounded-md border px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={invoiceNumberResetAnnually}
                    onChange={(event) => handleInvoiceNumberResetAnnuallyChange(event.target.checked)}
                    className="h-4 w-4"
                  />
                  {t('profile.invoiceNumberResetAnnually')}
                </label>
                <div className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-900 lg:col-span-3">
                  <span className="text-xs text-blue-700">{t('profile.invoiceNumberPreview')}</span>
                  <p className="font-semibold">{invoicePreview}</p>
                </div>
              </div>
            </div>
            <div className="space-y-3 border-b py-2">
              <div>
                <span className="text-sm text-gray-600">{t('profile.printTransactions')}</span>
                <p className="text-xs text-gray-500">{t('profile.printTransactionsDescription')}</p>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] [&>*]:max-w-full">
                <input
                  type="date"
                  value={reportFromDate}
                  onChange={(event) => setReportFromDate(event.target.value)}
                  className="w-full min-w-0 max-w-full rounded-md border px-3 py-2 text-sm"
                  aria-label={t('common.from')}
                />
                <input
                  type="date"
                  value={reportToDate}
                  onChange={(event) => setReportToDate(event.target.value)}
                  className="w-full min-w-0 max-w-full rounded-md border px-3 py-2 text-sm"
                  aria-label={t('common.to')}
                />
                <Button type="button" variant="outline" onClick={handlePrintTransactions}>
                  {isPreparingPrint ? 'Preparing...' : t('common.printSavePdf')}
                </Button>
                <Button type="button" variant="outline" onClick={handleDownloadTransactionsWord}>
                  {t('common.downloadWord')}
                </Button>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={includeCategoryInPrint}
                  onChange={(event) => handleIncludeCategoryInPrintChange(event.target.checked)}
                  className="h-4 w-4"
                />
                {t('profile.includeCategoryInPrint')}
              </label>
            </div>
            <div className="flex min-w-0 flex-col gap-1 border-b py-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-gray-600">{t('profile.currentPlan')}</span>
              <span className="text-sm font-medium">{planLabel}</span>
            </div>
            <div className="space-y-2 border-b py-2">
              <div className="grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.accessSource')}</p>
                  <p className="font-medium text-slate-950">{billingSourceLabel}</p>
                </div>
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.subscriptionStatus')}</p>
                  <p className="font-medium text-slate-950">{billingStatusLabel}</p>
                </div>
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.trialEnds')}</p>
                  <p className="font-medium text-slate-950">{formatBillingDate(accountAccess.trialEndsAt)}</p>
                </div>
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.currentPeriodEnd')}</p>
                  <p className="font-medium text-slate-950">{formatBillingDate(accountAccess.currentPeriodEnd)}</p>
                </div>
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.nextBillingDate')}</p>
                  <p className="font-medium text-slate-950">{accountAccess.cancelAtPeriodEnd ? t('billing.noRenewalScheduled') : formatBillingDate(accountAccess.nextBillingDate)}</p>
                </div>
                <div className="rounded-md border bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t('billing.renewalStatus')}</p>
                  <p className="font-medium text-slate-950">{accountAccess.cancelAtPeriodEnd ? t('billing.cancellationScheduled') : t('billing.renewsAutomatically')}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => router.push('/app/upgrade')}>
                  {accountAccess.plan === 'free' ? t('billing.upgrade') : t('billing.openBilling')}
                </Button>
                {accountAccess.canManageSubscription && (
                  <Button type="button" variant="outline" size="sm" onClick={handleManageSubscription} disabled={billingAction !== null}>
                    {billingAction === 'portal' ? t('common.loading') : t('billing.manageSubscription')}
                  </Button>
                )}
                {accountAccess.canCancelSubscription && (
                  <Button type="button" variant="outline" size="sm" onClick={handleCancelSubscription} disabled={billingAction !== null}>
                    {billingAction === 'cancel' ? t('common.loading') : t('billing.cancelSubscription')}
                  </Button>
                )}
                {accountAccess.cancelAtPeriodEnd && (
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">
                    {t('billing.cancelAtPeriodEnd')}: {formatBillingDate(accountAccess.currentPeriodEnd)}
                  </span>
                )}
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-4 border-b py-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 w-full space-y-3">
                <span className="text-sm text-gray-600">{t('profile.whatsappTitle')}</span>
                <p className="text-xs text-gray-500">{t('profile.whatsappDescription')}</p>
                <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-3">
                  <label className="min-w-0 space-y-1 text-xs text-slate-500">
                    <span>{t('profile.whatsappBusinessNumber')}</span>
                    <input disabled className="w-full min-w-0 max-w-full rounded-md border bg-slate-50 px-3 py-2 text-sm" placeholder="+49 ..." />
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-slate-500">
                    <span>{t('profile.whatsappPhoneNumberId')}</span>
                    <input disabled className="w-full min-w-0 max-w-full rounded-md border bg-slate-50 px-3 py-2 text-sm" placeholder={t('profile.whatsappPhoneNumberId')} />
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-slate-500">
                    <span>{t('profile.whatsappWebhook')}</span>
                    <input disabled className="w-full min-w-0 max-w-full rounded-md border bg-slate-50 px-3 py-2 text-sm" value="/api/whatsapp/webhook" readOnly />
                  </label>
                </div>
              </div>
              <div className="flex max-w-full flex-col items-start gap-2 sm:shrink-0 sm:items-end">
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                  {t('profile.whatsappStatus')}
                </span>
                <Button type="button" variant="outline" size="sm" className="max-w-full whitespace-normal" disabled>
                  {t('profile.whatsappComingSoon')}
                </Button>
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1 border-b py-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-gray-600">{t('profile.accountCreated')}</span>
              <span className="text-sm font-medium">
                {formatBillingDate(profile.created_at)}
              </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-gray-600">{t('profile.accountId')}</span>
              <span className="max-w-full break-all font-mono text-xs text-gray-500 sm:max-w-xs sm:truncate">
                {profile.profile_number ?? profile.id}
              </span>
            </div>
          </CardContent>
        </Card>

        {accountAccess.isAdmin && (
          <Card className="overflow-hidden lg:col-span-2">
            <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle>{t('profile.adminAccessManagement')}</CardTitle>
                <CardDescription>{t('profile.adminAccessDescription')}</CardDescription>
              </div>
              <Button asChild variant="outline">
                <Link href="/app/admin/users">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  {t('nav.adminUsers')}
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {adminError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {adminError}
                </div>
              )}
              <div className="rounded-lg border border-slate-200 p-4">
                <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{t('profile.upgradeRequests')}</p>
                    <p className="text-sm text-slate-500">{t('profile.upgradeRequestsDescription')}</p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                    {upgradeRequests.length}
                  </span>
                </div>
                {upgradeRequests.length === 0 ? (
                  <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">{t('profile.noUpgradeRequests')}</p>
                ) : (
                  <div className="space-y-3">
                    {upgradeRequests.map((request) => (
                      <div key={request.id} className="flex min-w-0 flex-col gap-3 rounded-md border border-slate-200 p-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0 space-y-1">
                          <p className="break-all font-medium text-slate-900">{request.user_email || request.user_id}</p>
                          <p className="text-sm text-slate-500">
                            {request.company_name || request.company_id} · {t('billing.status.pro')} · {formatBillingDate(request.created_at)}
                          </p>
                          {request.message && <p className="text-sm text-slate-600">{request.message}</p>}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" variant="outline" disabled={adminLoading} onClick={() => void handleUpgradeRequestReview(request, 'approved')}>
                            {t('profile.approvePro')}
                          </Button>
                          <Button type="button" variant="outline" disabled={adminLoading} onClick={() => void handleUpgradeRequestReview(request, 'rejected')}>
                            {t('profile.rejectRequest')}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {adminLoading && managedProfiles.length === 0 ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  {t('profile.loadingProfiles')}
                </div>
              ) : managedProfiles.length === 0 ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  {t('profile.noProfilesFound')}
                </div>
              ) : (
                managedProfiles.map((managedProfile) => {
                  const isCurrentUser = managedProfile.id === profile.id

                  return (
                    <div key={managedProfile.id} className="min-w-0 overflow-hidden rounded-lg border border-slate-200 p-3 sm:p-4">
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0 space-y-1">
                          <p className="break-words font-medium text-slate-900">
                            {managedProfile.full_name || managedProfile.email}
                          </p>
                          <p className="break-all text-sm text-slate-500">{managedProfile.email}</p>
                          <p className="text-sm text-slate-500">
                            {t('billing.subscription')}: {t(`billing.status.${managedProfile.plan}`)}
                            {managedProfile.isPro
                              ? managedProfile.subscriptionEndsAt
                                ? ` · ${t('common.until')} ${formatBillingDate(managedProfile.subscriptionEndsAt)}`
                                : ` · ${t('common.noExpiry')}`
                              : ''}
                          </p>
                          {managedProfile.subscriptionStatus === 'trialing' && managedProfile.trialEndsAt && (
                            <p className="text-sm text-slate-500">
                              {t('billing.trialEnds')}: {formatBillingDate(managedProfile.trialEndsAt)}
                            </p>
                          )}
                          <p className="text-sm text-slate-500">
                            {t('billing.source')}: {t(`billing.source.${managedProfile.subscriptionSource}`)} · {t('billing.status')}: {t(`billing.status.${managedProfile.subscriptionStatus}`)}
                          </p>
                          <p className="text-sm text-slate-500">
                            {t('billing.account')}: {managedProfile.isDeactivated ? t('common.deactivated') : t('common.active')}
                            {managedProfile.lastSignInAt
                              ? ` · ${t('profile.lastSignIn')} ${formatBillingDate(managedProfile.lastSignInAt)}`
                              : ''}
                          </p>
                          <p className="text-sm text-slate-500">
                            {t('billing.workspaces')}: {managedProfile.workspaceCount}
                            {managedProfile.workspaceNames.length > 0 ? ` · ${managedProfile.workspaceNames.join(', ')}` : ''}
                          </p>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                              {managedProfile.isAdmin ? t('profile.admin') : t('profile.user')}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                              {managedProfile.isPro ? t('billing.status.pro') : t('billing.status.free')}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                              {managedProfile.subscriptionSource === 'payment' ? t('billing.paidAutomatically') : t('billing.manualAccess')}
                            </span>
                            <span className={`rounded-full px-2.5 py-1 text-xs ${
                              managedProfile.isDeactivated
                                ? 'bg-red-100 text-red-700'
                                : 'bg-green-100 text-green-700'
                            }`}>
                              {managedProfile.isDeactivated ? t('common.deactivated') : t('common.activeAccount')}
                            </span>
                            <span className={`rounded-full px-2.5 py-1 text-xs ${
                              managedProfile.emailConfirmed
                                ? 'bg-green-100 text-green-700'
                                : 'bg-amber-100 text-amber-700'
                            }`}>
                              {managedProfile.emailConfirmed ? t('profile.emailConfirmed') : t('profile.emailUnconfirmed')}
                            </span>
                          </div>
                        </div>

                        <div className="flex min-w-0 max-w-full flex-wrap gap-2 [&>button]:max-w-full [&>button]:whitespace-normal">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading}
                            onClick={() => handleCopy(managedProfile.email, t('profile.emailAddress'))}
                          >
                            {t('profile.copyEmail')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading}
                            onClick={() => handleCopy(managedProfile.id, t('profile.accountId'))}
                          >
                            {t('profile.copyId')}
                          </Button>
                          <div
                            className="inline-flex max-w-full items-center overflow-hidden rounded-md border border-gray-300 bg-white text-sm"
                            aria-label={t('profile.monthsForUser').replace('{email}', managedProfile.email)}
                          >
                            <button
                              type="button"
                              className="px-3 py-2 text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                              disabled={adminLoading || getMonthsForProfile(managedProfile.id) <= 1}
                              onClick={() => setMonthsForProfile(managedProfile.id, getMonthsForProfile(managedProfile.id) - 1)}
                            >
                              -
                            </button>
                            <span className="min-w-0 border-x border-gray-300 px-2 py-2 text-center text-slate-700 sm:min-w-20 sm:px-3">
                              {getMonthsForProfile(managedProfile.id)} {getMonthsForProfile(managedProfile.id) === 1 ? t('common.month') : t('common.months')}
                            </span>
                            <button
                              type="button"
                              className="px-3 py-2 text-slate-700 hover:bg-slate-50"
                              disabled={adminLoading}
                              onClick={() => setMonthsForProfile(managedProfile.id, getMonthsForProfile(managedProfile.id) + 1)}
                            >
                              +
                            </button>
                          </div>
                          {managedProfile.subscriptionSource !== 'payment' && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={adminLoading}
                              onClick={() => handleAccessUpdate(managedProfile.id, managedProfile.isAdmin, !managedProfile.isPro)}
                            >
                              {managedProfile.isPro ? t('profile.removePro') : t('profile.grantPro')}
                            </Button>
                          )}
                          {managedProfile.subscriptionSource === 'payment' && (
                            <span className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
                              {t('billing.paidSubscription')}
                            </span>
                          )}
                          {managedProfile.subscriptionStatus === 'trialing' && managedProfile.trialProvider === 'paddle' && (
                            <div className="flex w-full flex-col gap-2 rounded-md border border-slate-200 p-3 sm:w-auto sm:min-w-72">
                              <label className="text-xs font-medium text-slate-600" htmlFor={`trial-end-${managedProfile.id}`}>
                                {t('profile.trialEndDate')}
                              </label>
                              <div className="flex flex-col gap-2 sm:flex-row">
                                <input
                                  id={`trial-end-${managedProfile.id}`}
                                  type="date"
                                  min={addDaysToDateOnly(formatDateOnlyInput(), 1)}
                                  value={trialEndByProfile[managedProfile.id] ?? managedProfile.trialEndsAt?.slice(0, 10) ?? ''}
                                  onChange={(event) => setTrialEndByProfile((current) => ({
                                    ...current,
                                    [managedProfile.id]: event.target.value,
                                  }))}
                                  className="min-h-10 min-w-0 rounded-md border border-slate-300 px-3 text-base"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  disabled={adminLoading}
                                  onClick={() => void handleTrialEndUpdate(managedProfile)}
                                >
                                  {t('profile.updateTrial')}
                                </Button>
                              </div>
                              <p className="text-xs text-slate-500">{t('profile.trialPaddleNotice')}</p>
                            </div>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading || managedProfile.emailConfirmed}
                            onClick={() => void handleAdminEmailAction(managedProfile, 'resend_confirmation')}
                          >
                            {t('profile.resendConfirmation')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading || managedProfile.emailConfirmed}
                            onClick={() => void handleAdminEmailAction(managedProfile, 'confirm_email')}
                          >
                            {t('profile.confirmEmailManually')}
                          </Button>
                          {!managedProfile.isPro && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={adminLoading}
                              onClick={() => handleAccessUpdate(managedProfile.id, managedProfile.isAdmin, true, undefined, true)}
                            >
                              {t('profile.grantProNow')}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading || isCurrentUser}
                            onClick={() => handleAccessUpdate(managedProfile.id, !managedProfile.isAdmin, managedProfile.isPro)}
                          >
                            {managedProfile.isAdmin ? t('profile.removeAdmin') : t('profile.makeAdmin')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={adminLoading || isCurrentUser}
                            onClick={() =>
                              handleAccessUpdate(
                                managedProfile.id,
                                managedProfile.isAdmin,
                                managedProfile.isPro,
                                !managedProfile.isDeactivated
                              )
                            }
                          >
                            {managedProfile.isDeactivated ? t('common.reactivate') : t('common.deactivate')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </CardContent>
          </Card>
        )}

        {/* Logout */}
        <Card className="overflow-hidden border-red-200 bg-red-50 lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-red-700">{t('profile.signOut')}</CardTitle>
            <CardDescription className="text-red-600">
              {t('profile.signOutDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={handleLogout}
              variant="outline"
              className="w-full text-red-700 border-red-200 hover:bg-red-100"
            >
              <LogOut className="h-4 w-4 mr-2" />
              {t('profile.signOut')}
            </Button>
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  )
}
