'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertCircle, Archive, Pencil, Plus, Printer } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { currencyOptions } from '@/lib/currency'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { getIntlLocale } from '@/lib/i18n-shared'
import { buildCashBookBalance, type CashBookEntry, type CashBookRegister } from '@/lib/cash-book'
import { buildCashBookPrintModel } from '@/lib/cash-book-print'
import { cashBookMinorToInput, formatCashBookAmount, parseCashBookAmount } from '@/lib/cash-book-money'
import { CashBookPrintDocument } from '@/components/cash-book/cash-book-print-document'

type RegisterRecord = {
  id: string
  company_id: string
  name: string
  description: string
  currency: string
  active: boolean
  opening_date: string | null
  closing_balance_minor: string
  has_entries: boolean
}

type EntryRecord = {
  id: string
  company_id: string
  register_id: string
  entry_kind: CashBookEntry['kind']
  entry_date: string
  amount_minor: string | number
  description: string
  receipt_reference: string | null
  created_at: string
  created_by: string
  idempotency_key: string
  opening_confirmed: boolean
  reverses_entry_id: string | null
  correction_reason: string | null
}

function localDate() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`))
}

function toDomainEntry(row: EntryRecord, currency: string): CashBookEntry {
  return {
    id: row.id,
    registerId: row.register_id,
    workspaceId: row.company_id,
    kind: row.entry_kind,
    date: row.entry_date,
    createdAt: row.created_at,
    createdBy: row.created_by,
    currency,
    amountMinor: Number(row.amount_minor),
    description: row.description,
    idempotencyKey: row.idempotency_key,
    receiptReference: row.receipt_reference,
    paymentMethod: row.entry_kind === 'income' || row.entry_kind === 'expense' ? 'cash' : null,
    openingConfirmed: row.opening_confirmed,
    reversesEntryId: row.reverses_entry_id,
    correctionReason: row.correction_reason,
  }
}

const inputClass = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-800'
const labelClass = 'grid gap-1.5 text-sm font-medium text-slate-700'

export default function CashBookAddonPage() {
  const { currentCompany, currentCompanyId, loading: workspaceLoading } = useCompany()
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const [registers, setRegisters] = useState<RegisterRecord[]>([])
  const [entries, setEntries] = useState<EntryRecord[]>([])
  const [selectedRegisterId, setSelectedRegisterId] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [registerName, setRegisterName] = useState('')
  const [registerDescription, setRegisterDescription] = useState('')
  const [registerCurrency, setRegisterCurrency] = useState(currentCompany?.currency ?? 'EUR')
  const [registerDialog, setRegisterDialog] = useState<'create' | 'edit' | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<RegisterRecord | null>(null)
  const [kind, setKind] = useState<CashBookEntry['kind']>('income')
  const [entryDate, setEntryDate] = useState(localDate)
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [receiptReference, setReceiptReference] = useState('')
  const [openingConfirmed, setOpeningConfirmed] = useState(false)
  const [fromDate, setFromDate] = useState(() => `${localDate().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(localDate)
  const [correctionTarget, setCorrectionTarget] = useState<EntryRecord | null>(null)
  const [correctionDate, setCorrectionDate] = useState(localDate)
  const [correctionKind, setCorrectionKind] = useState<'income' | 'expense'>('income')
  const [correctionAmount, setCorrectionAmount] = useState('')
  const [correctionDescription, setCorrectionDescription] = useState('')
  const [correctionReason, setCorrectionReason] = useState('')
  const workspaceIdRef = useRef(currentCompanyId)
  const registerRequestRef = useRef(0)
  const entriesRequestRef = useRef(0)
  const idempotencyRef = useRef(new Map<string, { signature: string; key: string }>())
  const registerDialogRef = useRef<HTMLDivElement | null>(null)
  const registerNameRef = useRef<HTMLInputElement | null>(null)
  const registerDialogTitleId = useId()
  const registerDialogOpenerRef = useRef<HTMLElement | null>(null)
  const pendingRef = useRef(pending)
  useBodyScrollLock(Boolean(registerDialog))
  workspaceIdRef.current = currentCompanyId
  pendingRef.current = pending

  const selectedRegister = registers.find((item) => item.id === selectedRegisterId) ?? null

  useEffect(() => {
    if (!registerDialog) return
    registerNameRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pendingRef.current) {
        event.preventDefault()
        setRegisterDialog(null)
      } else if (event.key === 'Tab' && registerDialogRef.current) {
        trapFocusWithin(registerDialogRef.current, event)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (registerDialogOpenerRef.current?.isConnected) registerDialogOpenerRef.current.focus()
    }
  }, [registerDialog])

  const loadRegisters = useCallback(async (workspaceId: string) => {
    const requestId = ++registerRequestRef.current
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/kassenbuch?workspaceId=${encodeURIComponent(workspaceId)}`, { cache: 'no-store' })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error ?? 'load_failed')
      if (workspaceIdRef.current !== workspaceId || registerRequestRef.current !== requestId) return
      setRegisters(result.registers ?? [])
      setEnabled(result.enabled === true)
      setSelectedRegisterId((current) => (result.registers ?? []).some((item: RegisterRecord) => item.id === current)
        ? current
        : result.registers?.[0]?.id ?? '')
      setEntries([])
    } catch {
      if (workspaceIdRef.current !== workspaceId || registerRequestRef.current !== requestId) return
      setRegisters([])
      setEntries([])
      setError('load')
    } finally {
      if (workspaceIdRef.current === workspaceId && registerRequestRef.current === requestId) setLoading(false)
    }
  }, [])

  const loadEntries = useCallback(async (workspaceId: string, registerId: string) => {
    const requestId = ++entriesRequestRef.current
    if (!registerId) {
      setEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/kassenbuch?workspaceId=${encodeURIComponent(workspaceId)}&registerId=${encodeURIComponent(registerId)}`, { cache: 'no-store' })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error ?? 'load_failed')
      if (workspaceIdRef.current !== workspaceId || entriesRequestRef.current !== requestId) return
      setEntries(result.entries ?? [])
      setEnabled(result.enabled === true)
    } catch {
      if (workspaceIdRef.current !== workspaceId || entriesRequestRef.current !== requestId) return
      setEntries([])
      setError('load')
    } finally {
      if (workspaceIdRef.current === workspaceId && entriesRequestRef.current === requestId) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setRegisters([])
    setEntries([])
    setSelectedRegisterId('')
    setEnabled(false)
    setError('')
    setMessage('')
    setRegisterName('')
    setRegisterDescription('')
    setRegisterCurrency(currentCompany?.currency ?? 'EUR')
    setRegisterDialog(null)
    setArchiveTarget(null)
    setKind('income')
    setEntryDate(localDate())
    setAmount('')
    setDescription('')
    setReceiptReference('')
    setOpeningConfirmed(false)
    setCorrectionTarget(null)
    setCorrectionAmount('')
    setCorrectionDescription('')
    setCorrectionReason('')
    idempotencyRef.current.clear()
    if (currentCompanyId) void loadRegisters(currentCompanyId)
  }, [currentCompanyId, currentCompany?.currency, loadRegisters])

  useEffect(() => {
    if (currentCompanyId && selectedRegisterId) void loadEntries(currentCompanyId, selectedRegisterId)
  }, [currentCompanyId, selectedRegisterId, loadEntries])

  const domainRegister: CashBookRegister | null = useMemo(() => selectedRegister && currentCompanyId ? {
    id: selectedRegister.id,
    workspaceId: currentCompanyId,
    currency: selectedRegister.currency,
    active: selectedRegister.active,
  } : null, [selectedRegister, currentCompanyId])
  const domainEntries = useMemo(() => selectedRegister
    ? entries.map((row) => toDomainEntry(row, selectedRegister.currency))
    : [], [entries, selectedRegister])
  const balance = useMemo(() => domainRegister
    ? buildCashBookBalance(domainRegister, domainEntries)
    : null, [domainEntries, domainRegister])
  const needsOpeningBalance = balance?.rows.length === 0
  const postingKind: CashBookEntry['kind'] = needsOpeningBalance ? 'opening' : kind
  const periodValid = Boolean(fromDate && toDate && fromDate <= toDate)
  const periodRows = balance?.rows.filter((row) => periodValid && row.entry.date >= fromDate && row.entry.date <= toDate) ?? []
  const printModel = balance && selectedRegister && currentCompany && periodValid
    ? buildCashBookPrintModel({
      balance,
      workspaceName: currentCompany.name,
      registerName: selectedRegister.name,
      currency: selectedRegister.currency,
      periodStart: fromDate,
      periodEnd: toDate,
    })
    : null
  const canPost = Boolean(enabled && selectedRegister?.active && !pending)

  function getIdempotencyKey(scope: string, signature: string) {
    const current = idempotencyRef.current.get(scope)
    if (current?.signature === signature) return current.key
    const key = crypto.randomUUID()
    idempotencyRef.current.set(scope, { signature, key })
    return key
  }

  async function mutate(url: string, payload: Record<string, unknown>, idempotencyScope?: string, method: 'POST' | 'PUT' = 'POST') {
    setPending(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error('write_failed')
      const result = await response.json().catch(() => ({}))
      if (idempotencyScope) idempotencyRef.current.delete(idempotencyScope)
      setMessage('saved')
      if (currentCompanyId) {
        if (url.endsWith('/registers')) {
          await loadRegisters(currentCompanyId)
          if (method === 'PUT' && selectedRegisterId) await loadEntries(currentCompanyId, selectedRegisterId)
        }
        else if (selectedRegisterId) await loadEntries(currentCompanyId, selectedRegisterId)
      }
      return result
    } catch {
      setError('write')
      return null
    } finally {
      setPending(false)
    }
  }

  async function createRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId) return
    const created = await mutate('/api/kassenbuch/registers', {
      workspaceId: currentCompanyId, name: registerName, description: registerDescription, currency: registerCurrency,
    })
    if (created) {
      setRegisterName('')
      setRegisterDescription('')
      setRegisterDialog(null)
      if (typeof created.registerId === 'string') setSelectedRegisterId(created.registerId)
    }
  }

  function openCreateRegister() {
    registerDialogOpenerRef.current = document.activeElement as HTMLElement | null
    setRegisterName('')
    setRegisterDescription('')
    setRegisterCurrency(currentCompany?.currency ?? 'EUR')
    setRegisterDialog('create')
  }

  function openEditRegister(register: RegisterRecord) {
    registerDialogOpenerRef.current = document.activeElement as HTMLElement | null
    setRegisterName(register.name)
    setRegisterDescription(register.description ?? '')
    setRegisterCurrency(register.currency)
    setSelectedRegisterId(register.id)
    setRegisterDialog('edit')
  }

  async function saveRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (registerDialog === 'create') {
      await createRegister(event)
      return
    }
    if (!currentCompanyId || !selectedRegister) return
    const saved = await mutate('/api/kassenbuch/registers', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      name: registerName,
      description: registerDescription,
      currency: registerCurrency,
    }, undefined, 'PUT')
    if (saved) setRegisterDialog(null)
  }

  async function toggleRegister(register: RegisterRecord) {
    if (!currentCompanyId) return false
    setPending(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/kassenbuch/registers', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: currentCompanyId, registerId: register.id, active: !register.active }),
      })
      if (!response.ok) throw new Error('write_failed')
      setMessage('saved')
      await loadRegisters(currentCompanyId)
      if (selectedRegisterId === register.id) await loadEntries(currentCompanyId, register.id)
      return true
    } catch {
      setError('write')
      return false
    } finally {
      setPending(false)
    }
  }

  async function postEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister) return
    let amountMinor: number
    try {
      amountMinor = parseCashBookAmount(amount, selectedRegister.currency)
    } catch {
      setError('write')
      return
    }
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id, kind: postingKind, date: entryDate,
      amountMinor, description: description.trim(), receiptReference: receiptReference.trim() || null,
      openingConfirmed,
    })
    const scope = `entry:${currentCompanyId}:${selectedRegister.id}`
    const created = await mutate('/api/kassenbuch/entries', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      kind: postingKind,
      date: entryDate,
      amountMinor,
      description,
      receiptReference: receiptReference || null,
      idempotencyKey: getIdempotencyKey(scope, signature),
      openingConfirmed,
    }, scope)
    if (created) {
      setAmount('')
      setDescription('')
      setReceiptReference('')
      setOpeningConfirmed(false)
    }
  }

  async function postCorrection(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister || !correctionTarget) return
    let replacementAmountMinor: number
    try {
      replacementAmountMinor = parseCashBookAmount(correctionAmount, selectedRegister.currency)
    } catch {
      setError('write')
      return
    }
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id, originalEntryId: correctionTarget.id,
      date: correctionDate, replacementKind: correctionKind, replacementAmountMinor,
      replacementDescription: correctionDescription.trim(), receiptReference: correctionTarget.receipt_reference,
      reason: correctionReason.trim(),
    })
    const scope = `correction:${currentCompanyId}:${selectedRegister.id}:${correctionTarget.id}`
    const saved = await mutate('/api/kassenbuch/corrections', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      originalEntryId: correctionTarget.id,
      date: correctionDate,
      replacementAmountMinor,
      replacementDescription: correctionDescription,
      receiptReference: correctionTarget.receipt_reference,
      reason: correctionReason,
      idempotencyKey: getIdempotencyKey(scope, signature),
    }, scope)
    if (saved) {
      setCorrectionTarget(null)
      setCorrectionAmount('')
      setCorrectionDescription('')
      setCorrectionReason('')
    }
  }

  const retry = () => currentCompanyId && selectedRegisterId
    ? void loadEntries(currentCompanyId, selectedRegisterId)
    : currentCompanyId ? void loadRegisters(currentCompanyId) : undefined

  return (
    <PageContainer>
      <PageHeader title={t('cashBook.moduleTitle')} description={t('cashBook.description')} />
      {(workspaceLoading || loading) && <p className="py-3 text-sm text-slate-600" role="status">{t('addons.loading')}</p>}
      {!workspaceLoading && !currentCompany && <p className="py-3 text-sm text-slate-600" role="status">{t('cashBook.noRegisterAccess')}</p>}
      {error && <div className="my-3 flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert"><span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{t(error === 'load' ? 'cashBook.loadingError' : 'cashBook.writeError')}</span><Button variant="outline" onClick={retry}>{t('addons.retry')}</Button></div>}
      {message && <p className="my-3 text-sm text-emerald-700" role="status">{t('cashBook.saved')}</p>}
      {currentCompany && !enabled && !error && <p className="my-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" role="status">{t('cashBook.disabledReadOnly')}</p>}

      <section className="mb-8 border-b border-slate-200 pb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-950">{t('cashBook.registers')}</h2>
          {enabled && currentCompany && <Button type="button" onClick={openCreateRegister}><Plus aria-hidden="true" />{t('cashBook.addRegister')}</Button>}
        </div>
        {registers.length === 0 && currentCompany && !loading && !error && <p className="text-sm text-slate-600">{t('cashBook.emptyRegisters')}</p>}
        {registers.length > 0 && <>
          <label className={`${labelClass} mb-4 max-w-xl`}>
            {t('cashBook.selectRegister')}
            <select className={inputClass} value={selectedRegisterId} onChange={(event) => setSelectedRegisterId(event.target.value)}>
              {registers.map((register) => <option key={register.id} value={register.id}>{register.name} · {register.currency} · {t(register.active ? 'cashBook.active' : 'cashBook.archived')}</option>)}
            </select>
          </label>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {registers.map((register) => {
              const isSelected = register.id === selectedRegisterId
              return <li key={register.id} className={`min-w-0 rounded-md border p-4 ${isSelected ? 'border-slate-500 bg-slate-50' : 'border-slate-200'}`}>
                <div className="flex items-start justify-between gap-3">
                  <button type="button" className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700" aria-pressed={isSelected} onClick={() => setSelectedRegisterId(register.id)}>
                    <span className="block break-words font-semibold text-slate-950">{register.name}</span>
                    <span className="mt-1 block text-xs text-slate-600">{register.currency} · {t(register.active ? 'cashBook.active' : 'cashBook.archived')}</span>
                  </button>
                  {enabled && <Button type="button" variant="outline" size="sm" onClick={() => openEditRegister(register)} aria-label={`${t('cashBook.editRegister')}: ${register.name}`}><Pencil aria-hidden="true" />{t('cashBook.editRegister')}</Button>}
                </div>
                {register.description && <p className="mt-2 break-words text-sm text-slate-600">{register.description}</p>}
                <dl className="mt-3 grid gap-1 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('cashBook.currentBalance')}</dt><dd className="whitespace-nowrap font-medium text-slate-950">{register.has_entries ? formatCashBookAmount(register.closing_balance_minor, register.currency, intlLocale) : t('cashBook.noOpeningBalance')}</dd></div>
                  {register.opening_date && <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('cashBook.openingDate')}</dt><dd className="whitespace-nowrap text-slate-800">{formatDate(register.opening_date, intlLocale)}</dd></div>}
                </dl>
                {enabled && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => register.active ? setArchiveTarget(register) : void toggleRegister(register)} disabled={pending}>
                  <Archive aria-hidden="true" />{t(register.active ? 'cashBook.archiveRegister' : 'cashBook.reactivateRegister')}
                </Button>}
              </li>
            })}
          </ul>
        </>}
      </section>

      {selectedRegister && balance && (
        <>
          {canPost && <form onSubmit={postEntry} className="mb-8 grid gap-3 border-b border-slate-200 pb-6 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="text-base font-semibold text-slate-950 sm:col-span-2 lg:col-span-4">{t('cashBook.newEntry')}</h2>
            {needsOpeningBalance
              ? <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-4">{t('cashBook.openingRequired')}</p>
              : <label className={labelClass}>{t('cashBook.kind')}<select className={inputClass} value={kind} onChange={(event) => setKind(event.target.value as CashBookEntry['kind'])}>
                <option value="income">{t('cashBook.incomeKind')}</option><option value="expense">{t('cashBook.expenseKind')}</option>
              </select></label>}
            <label className={labelClass}>{t(needsOpeningBalance ? 'cashBook.openingDate' : 'kassenbuch.date')}<input className={inputClass} type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} required /></label>
            <label className={labelClass}>{t(needsOpeningBalance ? 'cashBook.openingBalance' : 'cashBook.amount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
            <label className={labelClass}>{t('cashBook.receiptReference')}<input className={inputClass} value={receiptReference} onChange={(event) => setReceiptReference(event.target.value)} maxLength={500} /></label>
            <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{t('cashBook.entryDescription')}<input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} required /></label>
            {needsOpeningBalance && <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={openingConfirmed} onChange={(event) => setOpeningConfirmed(event.target.checked)} />{t('cashBook.openingConfirmed')}</label>}
            <Button type="submit" disabled={pending || (needsOpeningBalance && !openingConfirmed)}>{t('cashBook.saveEntry')}</Button>
          </form>}

          <section className="mb-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className={labelClass}>{t('cashBook.from')}<input className={inputClass} type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
            <label className={labelClass}>{t('cashBook.to')}<input className={inputClass} type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
            <Button variant="outline" onClick={() => printModel && window.print()} disabled={!periodValid || !printModel}><Printer aria-hidden="true" />{t('cashBook.print')}</Button>
          </section>
          {!periodValid && <p className="mb-3 text-sm text-rose-700" role="alert">{t('cashBook.periodInvalid')}</p>}
          <h2 className="mb-3 text-base font-semibold text-slate-950">{t('cashBook.history')}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead><tr className="border-y border-slate-300 text-left"><th className="p-2">{t('cashBook.incomeKind')}</th><th className="p-2">{t('cashBook.expenseKind')}</th><th className="p-2">{t('kassenbuch.date')}</th><th className="p-2">{t('cashBook.closing')}</th><th className="p-2">{t('cashBook.entryDescription')}</th><th className="p-2">{t('cashBook.receiptReference')}</th><th className="p-2" /></tr></thead>
              <tbody>{periodRows.map((row) => <tr key={row.entry.id} className="border-b border-slate-200 align-top">
                <td className="whitespace-nowrap p-2 text-right">{row.signedAmountMinor > 0 ? formatCashBookAmount(row.signedAmountMinor, selectedRegister.currency, intlLocale) : ''}</td>
                <td className="whitespace-nowrap p-2 text-right">{row.signedAmountMinor < 0 ? formatCashBookAmount(-row.signedAmountMinor, selectedRegister.currency, intlLocale) : ''}</td>
                <td className="whitespace-nowrap p-2">{formatDate(row.entry.date, intlLocale)}</td>
                <td className="whitespace-nowrap p-2 text-right">{formatCashBookAmount(row.balanceMinor, selectedRegister.currency, intlLocale)}</td>
                <td className="min-w-40 p-2">{row.entry.description}{row.entry.correctionReason && <p className="text-xs text-slate-500">{row.entry.correctionReason}</p>}</td>
                <td className="p-2">{row.entry.receiptReference ?? ''}</td>
                <td className="p-2">{enabled && row.entry.kind !== 'reversal' && !balance.rows.some((item) => item.entry.reversesEntryId === row.entry.id) && <Button type="button" variant="outline" size="sm" onClick={() => {
                  setCorrectionTarget(entries.find((entry) => entry.id === row.entry.id) ?? null)
                  setCorrectionKind(row.entry.kind === 'expense' ? 'expense' : 'income')
                  setCorrectionAmount(cashBookMinorToInput(Math.abs(row.signedAmountMinor), selectedRegister.currency))
                  setCorrectionDescription(row.entry.description)
                }}>{t('cashBook.correct')}</Button>}</td>
              </tr>)}{periodRows.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-slate-500">{t('cashBook.noEntries')}</td></tr>}</tbody>
            </table>
          </div>
          {correctionTarget && canPost && <form onSubmit={postCorrection} className="my-6 grid gap-3 border-y border-slate-200 py-5 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="text-base font-semibold sm:col-span-2 lg:col-span-4">{t('cashBook.correct')}: {t('cashBook.originalEntry')} {correctionTarget.entry_date}</h2>
            <label className={labelClass}>{t('cashBook.kind')}<select className={inputClass} value={correctionKind} onChange={(event) => setCorrectionKind(event.target.value as 'income' | 'expense')}><option value="income">{t('cashBook.incomeKind')}</option><option value="expense">{t('cashBook.expenseKind')}</option></select></label>
            <label className={labelClass}>{t('kassenbuch.date')}<input className={inputClass} type="date" value={correctionDate} onChange={(event) => setCorrectionDate(event.target.value)} required /></label>
            <label className={labelClass}>{t('cashBook.amount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={correctionAmount} onChange={(event) => setCorrectionAmount(event.target.value)} required /></label>
            <label className={labelClass}>{t('cashBook.correctionReason')}<input className={inputClass} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} required maxLength={2000} /></label>
            <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{t('cashBook.replacementDescription')}<input className={inputClass} value={correctionDescription} onChange={(event) => setCorrectionDescription(event.target.value)} required maxLength={2000} /></label>
            <Button type="submit" disabled={pending}>{t('cashBook.saveCorrection')}</Button>
            <Button type="button" variant="outline" onClick={() => setCorrectionTarget(null)}>{t('common.cancel')}</Button>
          </form>}
          {printModel && <CashBookPrintDocument model={printModel} />}
        </>
      )}
      {currentCompany && registers.length === 0 && !loading && !error && enabled && <p className="mt-5 text-sm text-slate-600">{t('cashBook.noRegisterSelected')}</p>}
      {registerDialog && <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/40 px-4 py-[max(1rem,env(safe-area-inset-top))] sm:py-12">
        <div ref={registerDialogRef} role="dialog" aria-modal="true" aria-labelledby={registerDialogTitleId} tabIndex={-1} className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto overscroll-contain rounded-md border border-slate-200 bg-white p-5 shadow-xl sm:max-h-[calc(100dvh-6rem)] sm:p-6">
          <h2 id={registerDialogTitleId} className="text-lg font-semibold text-slate-950">{t(registerDialog === 'create' ? 'cashBook.registerCreateTitle' : 'cashBook.registerEditTitle')}</h2>
          <form onSubmit={saveRegister} className="mt-5 grid gap-4">
            <label className={labelClass}>{t('cashBook.registerName')}<input ref={registerNameRef} className={inputClass} value={registerName} onChange={(event) => setRegisterName(event.target.value)} maxLength={120} required /></label>
            <label className={labelClass}>{t('cashBook.registerDescription')}<textarea className={inputClass} value={registerDescription} onChange={(event) => setRegisterDescription(event.target.value)} maxLength={2000} rows={3} /></label>
            <label className={labelClass}>{t('cashBook.currency')}<select className={inputClass} value={registerCurrency} onChange={(event) => setRegisterCurrency(event.target.value)} disabled={registerDialog === 'edit' && Boolean(selectedRegister?.has_entries)}>{currencyOptions.map((option) => <option key={option.code} value={option.code}>{option.code} · {option.label}</option>)}</select></label>
            {registerDialog === 'edit' && selectedRegister?.has_entries && <p className="text-sm text-slate-600">{t('cashBook.currencyLocked')}</p>}
            {error === 'write' && <p className="text-sm text-rose-700" role="alert">{t('cashBook.writeError')}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={pending} onClick={() => setRegisterDialog(null)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={pending || !registerName.trim()}>{t(registerDialog === 'create' ? 'cashBook.createRegister' : 'cashBook.saveRegister')}</Button>
            </div>
          </form>
        </div>
      </div>}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={archiveTarget ? `${t('cashBook.archiveRegister')}: ${archiveTarget.name}` : ''}
        description={t('cashBook.archiveConfirm')}
        confirmLabel={t('cashBook.archiveRegister')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (archiveTarget && await toggleRegister(archiveTarget)) setArchiveTarget(null)
        }}
      />
    </PageContainer>
  )
}
