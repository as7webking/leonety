'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { localDateInputValue } from '@/lib/finance-ui'
import { useRouter, useSearchParams } from 'next/navigation'
import { Bookmark, Building2, Download, Edit, FileText, PackagePlus, Printer, Trash2 } from 'lucide-react'
import { useWorkspaceAddons } from '@/contexts/workspace-addon-context'
import { CrmActions, CrmFilters, crmBadge, crmHeader } from '@/components/crm/list'
import { FinanceSearchInput } from '@/components/finance/finance-list'
import { savedTableViewsI18n } from '@/lib/saved-table-views-i18n'
import { EmptyState, LoadingSkeleton, PageContainer, PageHeader } from '@/components'
import { Button } from '@/components/ui/button'
import { InvoiceCashPayments } from '@/components/invoice-cash-payments'
import { Card, CardContent } from '@/components/ui/card'
import { EditorPreview, PreviewSheet, editorLabels } from '@/components/invoices/editor-preview'
import { AppSelect } from '@/components/app-select'
import { StandardInvoiceRenderer } from '@/components/invoices/standard-invoice-renderer'
import { useCompany } from '@/contexts/company-context'
import { useOfflineMode } from '@/contexts/offline-mode-context'
import { useI18n } from '@/contexts/i18n-context'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { loadCompanyBranding } from '@/lib/company-branding'
import { currencyOptions, normalizeCurrencyCode } from '@/lib/currency'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { InvoiceParties } from '@/components/invoices/invoice-parties'
import { createTransactionFxSnapshot, type TransactionFxSnapshot } from '@/lib/transaction-fx'
import { formatCountryValue } from '@/lib/countries'
import { createClient } from '@/lib/supabase-client'
import { getIntlLocale, type Locale } from '@/lib/i18n-shared'
import { filterInvoicesForClient } from '@/lib/client-invoice-navigation'
import { SavedTableViews } from '@/components/saved-table-views'
import type { InvoiceTableViewState } from '@/lib/saved-table-views'
import { createInvoiceDocumentModel, createInvoiceDocumentSnapshot, estimateInvoicePageCount, type InvoiceDocumentSnapshot } from '@/lib/invoice-document'
import { canDeleteInvoice, invoiceUpdateForFinalized, isInvoiceFinalized, shouldRecordInvoicePayments } from '@/lib/invoice-immutability'
import { getNotificationCenterText } from '@/lib/notification-center-i18n'
import {
  deleteOfflineInvoiceDraft,
  listOfflineInvoiceDrafts,
  invoiceParties,
  saveOfflineInvoiceDraft,
  type OfflineInvoiceDraft,
  type OfflineInvoiceDraftPayload,
} from '@/lib/offline-drafts'

type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled'
type InvoiceStatusFilter = 'all' | 'paid' | 'unpaid' | 'overdue' | 'cancelled'
const visibleInvoiceStatuses = ['sent', 'cancelled', 'paid'] as const
type InvoicePrintTemplate = 'business' | 'minimal'

const taxCountries = [
  { code: 'AL', label: 'Albania', standardRate: 20, reducedRate: 6 },
  { code: 'AD', label: 'Andorra', standardRate: 4.5, reducedRate: 1 },
  { code: 'AT', label: 'Austria', standardRate: 20, reducedRate: 10 },
  { code: 'BY', label: 'Belarus', standardRate: 20, reducedRate: 10 },
  { code: 'BE', label: 'Belgium', standardRate: 21, reducedRate: 6 },
  { code: 'BA', label: 'Bosnia and Herzegovina', standardRate: 17, reducedRate: 17 },
  { code: 'BG', label: 'Bulgaria', standardRate: 20, reducedRate: 9 },
  { code: 'HR', label: 'Croatia', standardRate: 25, reducedRate: 13 },
  { code: 'CY', label: 'Cyprus', standardRate: 19, reducedRate: 5 },
  { code: 'CZ', label: 'Czechia', standardRate: 21, reducedRate: 12 },
  { code: 'DK', label: 'Denmark', standardRate: 25, reducedRate: 25 },
  { code: 'EE', label: 'Estonia', standardRate: 24, reducedRate: 9 },
  { code: 'FI', label: 'Finland', standardRate: 25.5, reducedRate: 14 },
  { code: 'FR', label: 'France', standardRate: 20, reducedRate: 5.5 },
  { code: 'GE', label: 'Georgia', standardRate: 18, reducedRate: 18 },
  { code: 'DE', label: 'Germany', standardRate: 19, reducedRate: 7 },
  { code: 'GR', label: 'Greece', standardRate: 24, reducedRate: 13 },
  { code: 'HU', label: 'Hungary', standardRate: 27, reducedRate: 18 },
  { code: 'IS', label: 'Iceland', standardRate: 24, reducedRate: 11 },
  { code: 'IE', label: 'Ireland', standardRate: 23, reducedRate: 13.5 },
  { code: 'IT', label: 'Italy', standardRate: 22, reducedRate: 10 },
  { code: 'XK', label: 'Kosovo', standardRate: 18, reducedRate: 8 },
  { code: 'LV', label: 'Latvia', standardRate: 21, reducedRate: 12 },
  { code: 'LI', label: 'Liechtenstein', standardRate: 8.1, reducedRate: 2.6 },
  { code: 'LT', label: 'Lithuania', standardRate: 21, reducedRate: 9 },
  { code: 'LU', label: 'Luxembourg', standardRate: 17, reducedRate: 8 },
  { code: 'MT', label: 'Malta', standardRate: 18, reducedRate: 7 },
  { code: 'MD', label: 'Moldova', standardRate: 20, reducedRate: 8 },
  { code: 'MC', label: 'Monaco', standardRate: 20, reducedRate: 5.5 },
  { code: 'ME', label: 'Montenegro', standardRate: 21, reducedRate: 7 },
  { code: 'NL', label: 'Netherlands', standardRate: 21, reducedRate: 9 },
  { code: 'MK', label: 'North Macedonia', standardRate: 18, reducedRate: 5 },
  { code: 'NO', label: 'Norway', standardRate: 25, reducedRate: 15 },
  { code: 'PL', label: 'Poland', standardRate: 23, reducedRate: 8 },
  { code: 'PT', label: 'Portugal', standardRate: 23, reducedRate: 13 },
  { code: 'PT-AZ', label: 'Portugal (Azores)', standardRate: 18, reducedRate: 9 },
  { code: 'PT-MA', label: 'Portugal (Madeira)', standardRate: 22, reducedRate: 12 },
  { code: 'RO', label: 'Romania', standardRate: 19, reducedRate: 9 },
  { code: 'RU', label: 'Russia', standardRate: 20, reducedRate: 10 },
  { code: 'SM', label: 'San Marino', standardRate: 22, reducedRate: 10 },
  { code: 'RS', label: 'Serbia', standardRate: 20, reducedRate: 10 },
  { code: 'SK', label: 'Slovakia', standardRate: 23, reducedRate: 19 },
  { code: 'SI', label: 'Slovenia', standardRate: 22, reducedRate: 9.5 },
  { code: 'ES', label: 'Spain', standardRate: 21, reducedRate: 10 },
  { code: 'ES-IC', label: 'Spain (Canary Islands IGIC)', standardRate: 7, reducedRate: 3 },
  { code: 'SE', label: 'Sweden', standardRate: 25, reducedRate: 12 },
  { code: 'CH', label: 'Switzerland', standardRate: 8.1, reducedRate: 2.6 },
  { code: 'TR', label: 'Türkiye', standardRate: 20, reducedRate: 10 },
  { code: 'UA', label: 'Ukraine', standardRate: 20, reducedRate: 7 },
  { code: 'GB', label: 'United Kingdom', standardRate: 20, reducedRate: 5 },
] as const

type TaxCountryCode = typeof taxCountries[number]['code']
type TaxType = 'standard' | 'reduced' | 'none'
type PaymentMethod = 'cash' | 'bank_transfer' | 'card'

interface ClientOption {
  id: string
  name: string
  email: string | null
  phone: string | null
  client_company: string | null
  street: string | null
  house_number: string | null
  postal_code: string | null
  city: string | null
  country: string | null
  tax_number: string | null
  vat_id: string | null
}

interface CompanyInvoiceLegalDetails {
  legal_name: string | null
  legal_form: string | null
  legal_representative: string | null
  legal_street: string | null
  legal_house_number: string | null
  legal_postal_code: string | null
  legal_city: string | null
  legal_country_code: string | null
  legal_email: string | null
  legal_phone: string | null
  vat_id: string | null
  tax_number: string | null
  account_holder: string | null
  bank_name: string | null
  iban: string | null
  bic: string | null
  payment_terms: string | null
  commercial_register: string | null
  register_court: string | null
  registration_number: string | null
  professional_regulatory_info: string | null
  additional_legal_text: string | null
}

interface ProductOption {
  id: string
  name: string
  sku: string | null
  selling_price: number | string | null
  currency: string
  current_stock: number | string
}

interface InvoiceItem {
  id?: string
  description: string
  quantity: number
  unit_price: number
  tax_rate: number
  line_total: number
  unit?: string | null
}

interface InvoiceRecord {
  updated_at: string
  manageable?: boolean
  id: string
  company_id: string
  client_id: string | null
  invoice_number: string
  issue_date: string
  due_date: string | null
  currency: string
  subtotal: number
  tax_amount: number
  total: number
  status: InvoiceStatus
  notes: string | null
  payment_terms: string | null
  created_at: string
  document_snapshot?: InvoiceDocumentSnapshot | null
  seller_snapshot?: { draftSender?: unknown }
  buyer_snapshot?: { draftBuyer?: unknown }
  issued_at?: string | null
  clients?: ClientOption | null
  invoice_items?: InvoiceItem[]
  invoice_payments?: InvoicePaymentAllocation[]
  contract_id?: string | null
}

interface InvoicePaymentAllocation {
  id?: string
  method: PaymentMethod
  amount: number
  paid_at?: string | null
  reference?: string | null
  notes?: string | null
}

interface InvoiceFormState {
  client_id: string
  invoice_number: string
  issue_date: string
  due_date: string
  currency: string
  status: InvoiceStatus
  notes: string
  payment_terms: string
  tax_country: TaxCountryCode
  tax_type: TaxType
  payment_method: PaymentMethod
  amount_paid: string
  split_payment: boolean
  payments: InvoicePaymentAllocation[]
  items: InvoiceItem[]
}

interface ContractPrefillRow {
  id: string
  company_id: string
  client_id: string | null
  reference: string | null
  title: string | null
  terms_snapshot: Record<string, unknown> | null
}

type InvoiceNumberFormat = 'yy-seq' | 'yyyy-seq'

interface InvoicePaymentMeta {
  method: PaymentMethod
  amountPaid: string
  splitPayment: boolean
  payments: InvoicePaymentAllocation[]
}

interface InvoiceClientPrintFields {
  company: boolean
  email: boolean
  phone: boolean
  address: boolean
  taxNumber: boolean
  vatId: boolean
}

const defaultClientPrintFields: InvoiceClientPrintFields = {
  company: true,
  email: true,
  phone: true,
  address: true,
  taxNumber: true,
  vatId: true,
}

function getInvoicePaymentKey(invoiceId: string) {
  return `leonety-invoice-payment:${invoiceId}`
}

function loadInvoicePaymentMeta(invoiceId: string | null | undefined): InvoicePaymentMeta {
  if (!invoiceId || typeof window === 'undefined') {
    return { method: 'bank_transfer', amountPaid: '', splitPayment: false, payments: [] }
  }

  try {
    const parsed = JSON.parse(window.localStorage.getItem(getInvoicePaymentKey(invoiceId)) ?? '{}') as Partial<InvoicePaymentMeta>
    return {
      method: parsed.method === 'cash' || parsed.method === 'bank_transfer' || parsed.method === 'card' ? parsed.method : 'bank_transfer',
      amountPaid: typeof parsed.amountPaid === 'string' ? parsed.amountPaid : '',
      splitPayment: parsed.splitPayment === true,
      payments: Array.isArray(parsed.payments)
        ? parsed.payments
          .map((payment) => ({
            method: payment?.method === 'cash' || payment?.method === 'bank_transfer' || payment?.method === 'card' ? payment.method : 'bank_transfer',
            amount: Number(payment?.amount || 0),
            paid_at: typeof payment?.paid_at === 'string' ? payment.paid_at : null,
            reference: typeof payment?.reference === 'string' ? payment.reference : null,
            notes: typeof payment?.notes === 'string' ? payment.notes : null,
          }))
          .filter((payment) => payment.amount > 0)
        : [],
    }
  } catch {
    return { method: 'bank_transfer', amountPaid: '', splitPayment: false, payments: [] }
  }
}

function saveInvoicePaymentMeta(invoiceId: string, meta: InvoicePaymentMeta) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(getInvoicePaymentKey(invoiceId), JSON.stringify(meta))
}

function getClientPrintFieldsKey(companyId: string) {
  return `leonety-invoice-client-print-fields:${companyId}`
}

function loadClientPrintFields(companyId: string | null | undefined): InvoiceClientPrintFields {
  if (!companyId || typeof window === 'undefined') return defaultClientPrintFields

  try {
    const parsed = JSON.parse(window.localStorage.getItem(getClientPrintFieldsKey(companyId)) ?? '{}') as Partial<InvoiceClientPrintFields>
    return {
      company: typeof parsed.company === 'boolean' ? parsed.company : true,
      email: typeof parsed.email === 'boolean' ? parsed.email : true,
      phone: typeof parsed.phone === 'boolean' ? parsed.phone : true,
      address: typeof parsed.address === 'boolean' ? parsed.address : true,
      taxNumber: typeof parsed.taxNumber === 'boolean' ? parsed.taxNumber : true,
      vatId: typeof parsed.vatId === 'boolean' ? parsed.vatId : typeof parsed.taxNumber === 'boolean' ? parsed.taxNumber : true,
    }
  } catch {
    return defaultClientPrintFields
  }
}

function saveClientPrintFields(companyId: string, fields: InvoiceClientPrintFields) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(getClientPrintFieldsKey(companyId), JSON.stringify(fields))
}

interface SellerPrintFields {
  taxNumber: boolean
  vatId: boolean
}

const defaultSellerPrintFields: SellerPrintFields = { taxNumber: true, vatId: true }

function loadSellerPrintFields(companyId: string | null | undefined): SellerPrintFields {
  if (!companyId || typeof window === 'undefined') return defaultSellerPrintFields
  try {
    const parsed = JSON.parse(window.localStorage.getItem(`leonety-invoice-seller-print-fields:${companyId}`) ?? '{}') as Partial<SellerPrintFields>
    return {
      taxNumber: typeof parsed.taxNumber === 'boolean' ? parsed.taxNumber : true,
      vatId: typeof parsed.vatId === 'boolean' ? parsed.vatId : true,
    }
  } catch {
    return defaultSellerPrintFields
  }
}

const newItem = (taxRate = 19): InvoiceItem => ({
  description: '',
  quantity: 1,
  unit_price: 0,
  tax_rate: taxRate,
  line_total: 0,
  unit: '',
})

const newPaymentAllocation = (method: PaymentMethod = 'cash'): InvoicePaymentAllocation => ({
  method,
  amount: 0,
  paid_at: today(),
  reference: '',
  notes: '',
})

function toCents(value: number | string) {
  const normalized = typeof value === 'string' ? value.replace(',', '.') : String(value)
  const number = Number(normalized)
  return Number.isFinite(number) ? Math.round(number * 100) : 0
}

function formatInvoiceStatus(status: InvoiceStatus, t: (key: string) => string) {
  return t(`invoices.status.${status}`)
}

function today() {
  return localDateInputValue()
}

function calculateItems(items: InvoiceItem[]) {
  const normalizedItems = items.map((item) => {
    const quantity = Math.max(0, Number(item.quantity) || 0)
    const unitPrice = Math.max(0, Number(item.unit_price) || 0)
    const taxRate = Math.max(0, Number(item.tax_rate) || 0)
    const lineTotal = Number((quantity * unitPrice).toFixed(2))

    return {
      ...item,
      quantity,
      unit_price: unitPrice,
      tax_rate: taxRate,
      line_total: lineTotal,
    }
  })
  const subtotal = Number(normalizedItems.reduce((sum, item) => sum + item.line_total, 0).toFixed(2))
  const taxAmount = Number(normalizedItems.reduce((sum, item) => sum + item.line_total * (item.tax_rate / 100), 0).toFixed(2))

  return {
    items: normalizedItems,
    subtotal,
    taxAmount,
    total: Number((subtotal + taxAmount).toFixed(2)),
  }
}

function getInvoiceNumberSettings() {
  if (typeof window === 'undefined') {
    return { format: 'yy-seq' as InvoiceNumberFormat, digits: 3, prefix: '', separator: '-', nextNumber: 1, resetAnnually: true }
  }

  const savedFormat = window.localStorage.getItem('leonety-invoice-number-format') as InvoiceNumberFormat | null
  const savedDigits = Number(window.localStorage.getItem('leonety-invoice-number-digits'))
  const savedNextNumber = Number(window.localStorage.getItem('leonety-invoice-number-next'))
  const savedSeparator = window.localStorage.getItem('leonety-invoice-number-separator') ?? '-'

  return {
    format: savedFormat === 'yyyy-seq' ? savedFormat : 'yy-seq',
    digits: [3, 4, 5].includes(savedDigits) ? savedDigits : 3,
    prefix: (window.localStorage.getItem('leonety-invoice-number-prefix') ?? '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
    separator: ['-', '/', '.'].includes(savedSeparator) ? savedSeparator : '-',
    nextNumber: Number.isFinite(savedNextNumber) && savedNextNumber > 0 ? Math.floor(savedNextNumber) : 1,
    resetAnnually: window.localStorage.getItem('leonety-invoice-number-reset-annually') !== 'false',
  }
}

function makeInvoiceNumber(existingInvoices: InvoiceRecord[] = []) {
  const date = new Date()
  const settings = getInvoiceNumberSettings()
  const yearToken = settings.format === 'yyyy-seq'
    ? String(date.getFullYear())
    : String(date.getFullYear()).slice(-2)
  const prefixParts = [settings.prefix, yearToken].filter(Boolean)
  const numberPrefix = prefixParts.join(settings.separator)
  const escapedPrefix = numberPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const escapedSeparator = settings.separator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^${escapedPrefix}${escapedSeparator}(\\d+)$`)
  const highestSequence = existingInvoices.reduce((highest, invoice) => {
    const match = invoice.invoice_number.match(pattern)
    if (!match) return highest
    return Math.max(highest, Number(match[1]) || 0)
  }, settings.resetAnnually ? settings.nextNumber - 1 : 0)

  return `${numberPrefix}${settings.separator}${String(highestSequence + 1).padStart(settings.digits, '0')}`
}

function getTaxRate(countryCode: TaxCountryCode, taxType: TaxType) {
  if (taxType === 'none') return 0

  const country = taxCountries.find((item) => item.code === countryCode) ?? taxCountries[0]
  return taxType === 'reduced' ? country.reducedRate : country.standardRate
}

function getVatOptions(countryCode: TaxCountryCode, t: (key: string) => string) {
  const standardRate = getTaxRate(countryCode, 'standard')
  const reducedRate = getTaxRate(countryCode, 'reduced')

  return [
    { value: String(standardRate), label: `${standardRate}% · ${t('invoices.standardVat')}` },
    { value: String(reducedRate), label: `${reducedRate}% · ${t('invoices.reducedVat')}` },
    { value: '0', label: `0% · ${t('invoices.noVat')}` },
  ]
}

function getClientAddressLines(client: ClientOption | null | undefined, locale: Locale) {
  if (!client) return []
  const streetLine = [client.street, client.house_number].filter(Boolean).join(' ')
  const cityLine = [client.postal_code, client.city].filter(Boolean).join(' ')

  return [streetLine, cityLine, formatCountryValue(client.country, locale)].filter(Boolean)
}

function isMissingOptionalColumn(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(error && ['42703', 'PGRST204', 'PGRST205'].includes(error.code ?? ''))
}

function stripOptionalTitle<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.title
  return next
}

function stripOptionalAccountingFields<T extends Record<string, unknown>>(payload: T) {
  const next = stripOptionalTitle(payload)
  delete next.invoice_id
  delete next.client_id
  delete next.reference
  delete next.payment_method
  return next
}

function stripTransactionFxSnapshot<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.workspace_amount
  delete next.workspace_currency
  delete next.exchange_rate
  delete next.exchange_rate_source
  delete next.exchange_rate_at
  delete next.exchange_rate_date
  return next
}

export default function InvoicesPage() {
  const { currentCompany } = useCompany()
  return <WorkspaceInvoices key={currentCompany?.id} />
}

function WorkspaceInvoices() {
  const { format: formatCurrency, position: currencySymbolPosition } = useCurrencyFormat()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [supabase] = useState(() => createClient())
  const { currentCompany, loading: companyLoading } = useCompany()
  const { isOnline, userId, refreshDrafts, reportStorageUnavailable } = useOfflineMode()
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const listDate = new Intl.DateTimeFormat(intlLocale, { timeZone: 'UTC' })
  const displayDate = (date: string) => listDate.format(new Date(date + 'T00:00:00Z'))
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([])
  const [clients, setClients] = useState<ClientOption[]>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [quickClient, setQuickClient] = useState({ name: '', phone: '', interested_in: '' })
  const [loading, setLoading] = useState(true)
  const [loadedInvoiceWorkspace, setLoadedInvoiceWorkspace] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const editorHeading = useRef<HTMLHeadingElement>(null)
  const editorError = useRef<HTMLParagraphElement>(null)
  const submitting = useRef(false)
  const [previewLabel, draftLabel, issueLabel, discardLabel] = editorLabels[locale]
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRecord | null>(null)
  const addons = useWorkspaceAddons()
  const cashInactive = addons.workspaceId === currentCompany?.id && !addons.loading && !addons.error
    && !addons.activations.some(item => item.addonId === 'kassenbuch-de' && item.enabled)
  const revising = Boolean(editingInvoice?.manageable && cashInactive)
  const isFinalizedInvoice = Boolean(editingInvoice && isInvoiceFinalized(editingInvoice) && !revising)
  const isExistingPaidInvoice = Boolean(isFinalizedInvoice && editingInvoice?.status === 'paid')
  const [printingInvoice, setPrintingInvoice] = useState<InvoiceRecord | null>(null)
  const [combinedPrintInvoices, setCombinedPrintInvoices] = useState<InvoiceRecord[]>([])
  const [printTemplateDialogOpen, setPrintTemplateDialogOpen] = useState(false)
  const [printTemplate, setPrintTemplate] = useState<InvoicePrintTemplate>('business')
  const printDialogRef = useRef<HTMLElement | null>(null)
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<Set<string>>(new Set())
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<InvoiceStatusFilter>('all')
  const [deleteInvoice, setDeleteInvoice] = useState<InvoiceRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [sourceContractId, setSourceContractId] = useState('')
  const [sourceContractClientId, setSourceContractClientId] = useState('')
  const [prefilledContractId, setPrefilledContractId] = useState('')
  const [prefilledClientId, setPrefilledClientId] = useState('')
  const [message, setMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [downloadingElectronicInvoiceId, setDownloadingElectronicInvoiceId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [invoiceLocalDraftId, setInvoiceLocalDraftId] = useState<string | null>(null)
  const [invoiceDraftWorkspaceId, setInvoiceDraftWorkspaceId] = useState<string | null>(null)
  const [reviewingLocalDraft, setReviewingLocalDraft] = useState(false)
  const [invoiceLocalDrafts, setInvoiceLocalDrafts] = useState<OfflineInvoiceDraft[]>([])
  const quickClientLocalId = useRef<string | null>(null)
  const localDraftWriteRef = useRef<Promise<unknown> | null>(null)
  const openedNotificationInvoiceRef = useRef('')
  const [companyLogo, setCompanyLogo] = useState('')
  const [issuerProfile, setIssuerProfile] = useState<{ userId: string; name: string; email: string } | null>(null)
  const [companyBrandingLoaded, setCompanyBrandingLoaded] = useState(false)
  const [companyLegalDetails, setCompanyLegalDetails] = useState<CompanyInvoiceLegalDetails | null>(null)
  const termsEdited = useRef(false)
  const [companyLegalLoaded, setCompanyLegalLoaded] = useState(false)
  const [includeSellerDetails, setIncludeSellerDetails] = useState(true)
  const [includeIssuerDetails, setIncludeIssuerDetails] = useState(true)
  const [sellerPrintFields, setSellerPrintFields] = useState<SellerPrintFields>(defaultSellerPrintFields)
  const [includeClientDetails, setIncludeClientDetails] = useState(true)
  const [supportsClientDetails, setSupportsClientDetails] = useState(true)
  const [clientPrintFields, setClientPrintFields] = useState<InvoiceClientPrintFields>(defaultClientPrintFields)
  const requestedClientId = searchParams.get('clientId')?.trim() ?? ''
  const requestedInvoiceId = searchParams.get('invoiceId')?.trim() ?? ''
  const createForClientRequested = searchParams.get('create') === '1'
  const requestedGenericCreate = createForClientRequested && !requestedClientId
  const consumedQuickCreateRef = useRef(false)
  const [formData, setFormData] = useState<InvoiceFormState>({
    client_id: '',
    invoice_number: makeInvoiceNumber(),
    issue_date: today(),
    due_date: '',
    currency: 'USD',
    status: 'draft',
    notes: '',
    payment_terms: '',
    tax_country: 'DE',
    tax_type: 'standard',
    payment_method: 'bank_transfer',
    amount_paid: '',
    split_payment: false,
    payments: [],
    items: [newItem()],
  })

  const filteredInvoices = useMemo(() => filterInvoicesForClient(invoices, requestedClientId).filter((invoice) => {
    const term = invoiceSearch.trim().toLowerCase()
    if (term && !invoice.invoice_number.toLowerCase().includes(term)) return false
    if (statusFilter === 'all') return true
    if (statusFilter === 'unpaid') return invoice.status === 'draft' || invoice.status === 'sent' || invoice.status === 'overdue'
    return invoice.status === statusFilter
  }), [invoices, requestedClientId, statusFilter, invoiceSearch])
  const applySavedInvoiceView = useCallback((view: InvoiceTableViewState) => {
    setStatusFilter(view.statusFilter)
    setSelectedInvoiceIds(new Set())
  }, [])
  const filteredClient = useMemo(
    () => requestedClientId ? clients.find((client) => client.id === requestedClientId) ?? null : null,
    [clients, requestedClientId]
  )
  const selectedInvoices = useMemo(
    () => invoices.filter((invoice) => selectedInvoiceIds.has(invoice.id)),
    [invoices, selectedInvoiceIds]
  )
  const allVisibleInvoicesSelected = filteredInvoices.length > 0 && filteredInvoices.every((invoice) => selectedInvoiceIds.has(invoice.id))
  const calculated = useMemo(() => calculateItems(formData.items), [formData.items])
  const invoiceTotalForPayment = isFinalizedInvoice ? Number(editingInvoice?.total ?? 0) : calculated.total
  const invoiceSubtotalForDisplay = isFinalizedInvoice ? Number(editingInvoice?.subtotal ?? 0) : calculated.subtotal
  const invoiceTaxForDisplay = isFinalizedInvoice ? Number(editingInvoice?.tax_amount ?? 0) : calculated.taxAmount
  const vatOptions = useMemo(() => getVatOptions(formData.tax_country, t), [formData.tax_country, t])

  const [overrides, setOverrides] = useState<ReturnType<typeof invoiceParties> | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const parties = useMemo(() => {
    const defaults = invoiceParties(companyLegalDetails, clients.find(c => c.id === formData.client_id))
    return {
      sender: overrides?.sender ?? defaults.sender,
      buyer: overrides?.buyer.id === formData.client_id ? overrides.buyer : defaults.buyer,
    }
  }, [clients, companyLegalDetails, formData.client_id, overrides])

  const presentSeller = (details: ReturnType<typeof invoiceParties>['sender']) => {
    const legalAddress = [
      [details.legal_street, details.legal_house_number].filter(Boolean).join(' '),
      [details.legal_postal_code, details.legal_city].filter(Boolean).join(' '),
      details.legal_country_code ? formatCountryValue(details.legal_country_code, locale) : '',
    ].filter(Boolean)

    return {
      name: details.legal_name?.trim() || '',
      legalForm: details.legal_form?.trim() ?? '',
      logo: companyLogo,
      address: legalAddress.join('\n'),
      email: details.legal_email?.trim() ?? '',
      taxNumber: details.tax_number?.trim() ?? '',
      vatId: details.vat_id?.trim() ?? '',
      phone: details.legal_phone?.trim() ?? '',
      representative: details.legal_representative?.trim() ?? '',
      commercialRegister: details.commercial_register?.trim() ?? '',
      registerCourt: details.register_court?.trim() ?? '',
      registrationNumber: details.registration_number?.trim() ?? '',
      professionalRegulatoryInfo: details.professional_regulatory_info?.trim() ?? '',
      additionalLegalText: details.additional_legal_text?.trim() ?? '',
      iban: details.iban,
      bic: details.bic,
      accountHolder: details.account_holder?.trim() ?? '',
      bankName: details.bank_name?.trim() ?? '',
      showDetails: includeSellerDetails,
      visibleFields: sellerPrintFields,
    }
  }

  const buyerPrintPresentation = useMemo(() => ({
    ...clientPrintFields,
    company: includeClientDetails && clientPrintFields.company,
    email: includeClientDetails && clientPrintFields.email,
    phone: includeClientDetails && clientPrintFields.phone,
    taxNumber: includeClientDetails && clientPrintFields.taxNumber,
    vatId: includeClientDetails && clientPrintFields.vatId,
  }), [clientPrintFields, includeClientDetails])

  const buildInvoiceDocument = (invoice: InvoiceRecord, repeatBankDetails: boolean) => {
    const paymentMeta = loadInvoicePaymentMeta(invoice.id)
    const saved = invoice.status === 'draft' ? invoiceParties(invoice.seller_snapshot?.draftSender, invoice.buyer_snapshot?.draftBuyer) : null
    const buyer = saved?.buyer.id && saved.buyer.id === invoice.client_id ? saved.buyer : invoice.clients
    return createInvoiceDocumentModel({ ...invoice, clients: buyer }, {
      seller: presentSeller(saved && invoice.seller_snapshot?.draftSender ? saved.sender : invoiceParties(companyLegalDetails, null).sender),
      issuerProfile: issuerProfile?.userId === userId ? { name: issuerProfile.name, email: issuerProfile.email } : null,
      showIssuer: includeIssuerDetails,
      buyerAddressLines: getClientAddressLines(buyer, locale),
      buyerVisibleFields: buyerPrintPresentation,
      paymentTerms: invoice.payment_terms ?? null,
      payment: {
        method: paymentMeta.method,
        amountPaid: Number(paymentMeta.amountPaid || invoice.total),
        splitPayment: paymentMeta.splitPayment,
        allocations: paymentMeta.payments.map((payment) => ({
          method: payment.method,
          amount: payment.amount,
          reference: payment.reference ?? null,
        })),
        groupAllocations: repeatBankDetails,
        repeatBankDetails,
      },
    })
  }

  const hasLegacyLivePresentation = (invoice: InvoiceRecord) => invoice.status !== 'draft' && !invoice.document_snapshot

  const confirmLegacyPresentation = (selected: InvoiceRecord[]) => {
    if (!selected.some(hasLegacyLivePresentation)) return true
    return window.confirm(t('invoices.legacySnapshotWarning'))
  }

  useBodyScrollLock(Boolean(deleteInvoice || printTemplateDialogOpen))

  useEffect(() => {
    if (!printTemplateDialogOpen) return
    const dialog = printDialogRef.current
    const opener = document.activeElement as HTMLElement | null
    dialog?.querySelector<HTMLElement>('button')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setPrintTemplateDialogOpen(false)
        setPrintingInvoice(null)
        setCombinedPrintInvoices([])
      } else if (event.key === 'Tab' && dialog) {
        trapFocusWithin(dialog, event)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (opener?.isConnected) opener.focus()
    }
  }, [printTemplateDialogOpen])

  useEffect(() => {
    const updateInvoicePagination = () => {
      const printRoots = Array.from(document.querySelectorAll<HTMLElement>('.print-area.print-invoice[data-invoice-print-root]'))
      for (const root of printRoots) {
        const documents = Array.from(root.querySelectorAll<HTMLElement>('.invoice-print-document'))
        const pageHeights = documents.map((document) => Number.parseFloat(window.getComputedStyle(document).minHeight))
        const pages = estimateInvoicePageCount(documents.map((document) => document.scrollHeight), pageHeights[0] ?? 0)
        root.classList.toggle('invoice-print-show-page-numbers', pages > 2)
      }
    }

    window.addEventListener('beforeprint', updateInvoicePagination)
    return () => window.removeEventListener('beforeprint', updateInvoicePagination)
  }, [])

  useEffect(() => {
    if (!currentCompany) {
      setCompanyBrandingLoaded(false)
      return
    }
    setCompanyBrandingLoaded(false)
    const branding = loadCompanyBranding(currentCompany.id)
    setCompanyLogo(branding.logo)
    setIncludeSellerDetails(window.localStorage.getItem(`leonety-include-company-address:${currentCompany.id}`) !== 'false')
    const legacySellerVisibility = window.localStorage.getItem(`leonety-include-company-address:${currentCompany.id}`) !== 'false'
    setIncludeIssuerDetails(window.localStorage.getItem(`leonety-include-invoice-issuer:${currentCompany.id}`) === null
      ? legacySellerVisibility
      : window.localStorage.getItem(`leonety-include-invoice-issuer:${currentCompany.id}`) !== 'false')
    setSellerPrintFields(loadSellerPrintFields(currentCompany.id))
    setIncludeClientDetails(window.localStorage.getItem(`leonety-include-invoice-client-details:${currentCompany.id}`) !== 'false')
    setClientPrintFields(loadClientPrintFields(currentCompany.id))
    setCompanyBrandingLoaded(true)
  }, [currentCompany])

  useEffect(() => {
    const companyId = currentCompany?.id
    setCompanyLegalDetails(null)
    setCompanyLegalLoaded(!companyId)
    if (!companyId) return

    let active = true
    void fetch(`/api/workspaces/legal?companyId=${encodeURIComponent(companyId)}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as { legal?: CompanyInvoiceLegalDetails }
        if (!active) return
        if (!response.ok || !payload.legal) {
          console.error('[invoice-document] company legal details unavailable')
          setCompanyLegalLoaded(true)
          return
        }
        const legal = payload.legal
        setCompanyLegalDetails(legal)

        setCompanyLegalLoaded(true)
      })
      .catch(() => {
        if (!active) return
        setCompanyLegalLoaded(true)
      })
    return () => { active = false }
  }, [currentCompany?.id])

  useEffect(() => {
    setIssuerProfile(null)
    if (!userId) return

    let active = true
    void supabase
      .from('profiles')
      .select('full_name, email')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active || error || !data) return
        setIssuerProfile({
          userId,
          name: data.full_name?.trim() ?? '',
          email: data.email?.trim() ?? '',
        })
      })

    return () => { active = false }
  }, [supabase, userId])

  const handleIncludeSellerDetailsChange = (checked: boolean) => {
    setIncludeSellerDetails(checked)
    if (currentCompany) {
      window.localStorage.setItem(`leonety-include-company-address:${currentCompany.id}`, String(checked))
    }
  }

  const handleIncludeIssuerChange = (checked: boolean) => {
    setIncludeIssuerDetails(checked)
    if (currentCompany) window.localStorage.setItem(`leonety-include-invoice-issuer:${currentCompany.id}`, String(checked))
  }

  const handleSellerPrintFieldChange = (field: keyof SellerPrintFields, checked: boolean) => {
    setSellerPrintFields((current) => {
      const next = { ...current, [field]: checked }
      if (currentCompany) window.localStorage.setItem(`leonety-invoice-seller-print-fields:${currentCompany.id}`, JSON.stringify(next))
      return next
    })
  }

  const handleIncludeClientDetailsChange = (checked: boolean) => {
    setIncludeClientDetails(checked)
    if (currentCompany) window.localStorage.setItem(`leonety-include-invoice-client-details:${currentCompany.id}`, String(checked))
  }

  const handleClientPrintFieldChange = (field: keyof InvoiceClientPrintFields, checked: boolean) => {
    setClientPrintFields((current) => {
      const next = { ...current, [field]: checked }
      if (currentCompany) {
        saveClientPrintFields(currentCompany.id, next)
      }
      return next
    })
  }

  const resetForm = useCallback(() => {
    const defaultTaxRate = getTaxRate('DE', 'standard')
    setEditingInvoice(null)
    setInvoiceLocalDraftId(null)
    setInvoiceDraftWorkspaceId(null)
    setReviewingLocalDraft(false)
    quickClientLocalId.current = null
    setFormData({
      client_id: '',
      invoice_number: makeInvoiceNumber(invoices),
      issue_date: today(),
      due_date: '',
      currency: normalizeCurrencyCode(currentCompany?.currency ?? 'USD'),
      status: 'draft',
      notes: '',
      payment_terms: '',
      tax_country: 'DE',
      tax_type: 'standard',
      payment_method: 'bank_transfer',
      amount_paid: '',
      split_payment: false,
      payments: [],
      items: [newItem(defaultTaxRate)],
    })
    termsEdited.current = false
    setShowForm(false)
    setQuickClient({ name: '', phone: '', interested_in: '' })
    setSourceContractId('')
    setSourceContractClientId('')
  }, [currentCompany, invoices])

  const refreshInvoiceDraftList = useCallback(async () => {
    if (!userId || !currentCompany) {
      setInvoiceLocalDrafts([])
      return
    }
    try {
      setInvoiceLocalDrafts(await listOfflineInvoiceDrafts(userId, currentCompany.id))
    } catch {
      reportStorageUnavailable()
    }
  }, [currentCompany, reportStorageUnavailable, userId])

  const saveCurrentInvoiceLocally = useCallback(async () => {
    if (!showForm || editingInvoice || !invoiceLocalDraftId || !invoiceDraftWorkspaceId || !userId) return
    const hasDraftContent = Boolean(
      overrides || formData.client_id
      || quickClient.name.trim()
      || quickClient.phone.trim()
      || quickClient.interested_in.trim()
      || formData.notes.trim()
      || formData.payment_terms.trim()
      || formData.issue_date !== today()
      || formData.due_date
      || formData.tax_country !== 'DE'
      || formData.tax_type !== 'standard'
      || normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany?.currency ?? 'USD')
      || formData.items.some((item) => item.description.trim() || item.unit_price !== 0 || item.quantity !== 1 || item.unit?.trim())
    )
    if (!hasDraftContent) return
    const selectedClient = clients.find((client) => client.id === formData.client_id)
    const manualClientId = quickClient.name.trim()
      ? (quickClientLocalId.current ??= crypto.randomUUID())
      : ''
    const payload: OfflineInvoiceDraftPayload = {
      ...(overrides || companyLegalDetails ? { parties } : {}),
      clientId: formData.client_id,
      clientName: selectedClient?.name ?? '',
      quickClient: {
        id: manualClientId,
        name: quickClient.name,
        phone: quickClient.phone,
        interestedIn: quickClient.interested_in,
      },
      items: formData.items.map((item, index) => ({
        id: item.id ?? `local-item-${index + 1}`,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate,
        unit: item.unit ?? '',
      })),
      issueDate: formData.issue_date,
      dueDate: formData.due_date,
      currency: normalizeCurrencyCode(formData.currency),
      taxCountry: formData.tax_country,
      taxType: formData.tax_type,
      notes: formData.notes,
      paymentTerms: formData.payment_terms,
    }
    const draftWorkspaceId = invoiceDraftWorkspaceId
    const write = saveOfflineInvoiceDraft(userId, draftWorkspaceId, invoiceLocalDraftId, payload)
      .then(async (draft) => {
        if (currentCompany?.id === draftWorkspaceId) {
          setInvoiceLocalDrafts((current) => [draft, ...current.filter((item) => item.key !== draft.key)])
        }
        await refreshDrafts()
      })
      .catch((error) => {
        if (error instanceof Error && error.message === 'offline_draft_limit_reached') {
          setErrorMessage(t('offline.invoice.limitReached'))
        } else {
          reportStorageUnavailable()
          setErrorMessage(t('offline.invoice.storageFailed'))
        }
        throw error
      })
    localDraftWriteRef.current = write
    await write
  }, [
    clients,
    currentCompany,
    editingInvoice,
    formData,
    invoiceDraftWorkspaceId,
    invoiceLocalDraftId,
    overrides,
    parties,
    companyLegalDetails,
    quickClient,
    refreshDrafts,
    reportStorageUnavailable,
    showForm,
    t,
    userId,
  ])

  useEffect(() => {
    void refreshInvoiceDraftList()
  }, [refreshInvoiceDraftList])

  useEffect(() => {
    if (!showForm || editingInvoice || !invoiceLocalDraftId || !userId || !currentCompany) return
    const timer = window.setTimeout(() => { void saveCurrentInvoiceLocally().catch(() => undefined) }, 400)
    return () => window.clearTimeout(timer)
  }, [currentCompany, editingInvoice, invoiceLocalDraftId, saveCurrentInvoiceLocally, showForm, userId])

  useEffect(() => {
    const handleOffline = () => {
      if (!invoiceLocalDraftId || editingInvoice) return
      setReviewingLocalDraft(true)
      setFormData((current) => ({
        ...current,
        invoice_number: '',
        status: 'sent',
        amount_paid: '',
        split_payment: false,
        payments: [],
      }))
    }
    const handleOnline = () => {
      if (!invoiceLocalDraftId || editingInvoice) return
      setFormData((current) => current.invoice_number
        ? current
        : { ...current, invoice_number: makeInvoiceNumber(invoices), status: 'sent' })
    }
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [editingInvoice, invoiceLocalDraftId, invoices])

  const openCreateForm = useCallback((clientId = '') => {
    setOverrides(null)
    const defaultTaxRate = getTaxRate('DE', 'standard')
    const canSaveOnline = isOnline && navigator.onLine
    setEditingInvoice(null)
    setInvoiceLocalDraftId(crypto.randomUUID())
    setInvoiceDraftWorkspaceId(currentCompany?.id ?? null)
    setReviewingLocalDraft(!canSaveOnline)
    quickClientLocalId.current = null
    setFormData({
      client_id: clientId,
      invoice_number: canSaveOnline ? makeInvoiceNumber(invoices) : '',
      issue_date: today(),
      due_date: '',
      currency: normalizeCurrencyCode(currentCompany?.currency ?? 'USD'),
      status: 'draft',
      notes: '',
      payment_terms: companyLegalDetails?.payment_terms ?? '',
      tax_country: 'DE',
      tax_type: 'standard',
      payment_method: 'bank_transfer',
      amount_paid: '',
      split_payment: false,
      payments: [],
      items: [newItem(defaultTaxRate)],
    })
    setQuickClient({ name: '', phone: '', interested_in: '' })
    setSourceContractId('')
    setSourceContractClientId('')
    setShowForm(true)
  }, [companyLegalDetails?.payment_terms, currentCompany?.currency, currentCompany?.id, invoices, isOnline])

  const reviewLocalInvoiceDraft = async (draft: OfflineInvoiceDraft) => {
    if (showForm && invoiceLocalDraftId && invoiceLocalDraftId !== draft.localId) {
      try {
        await saveCurrentInvoiceLocally()
      } catch {
        return
      }
    }
    const payload = draft.payload
    quickClientLocalId.current = payload.quickClient.id || null
    setOverrides(payload.parties ?? null)
    setEditingInvoice(null)
    setSourceContractId('')
    setSourceContractClientId('')
    setInvoiceLocalDraftId(draft.localId)
    setInvoiceDraftWorkspaceId(draft.workspaceId)
    setReviewingLocalDraft(true)
    setQuickClient({
      name: payload.quickClient.name,
      phone: payload.quickClient.phone,
      interested_in: payload.quickClient.interestedIn,
    })
    setFormData({
      client_id: payload.clientId,
      invoice_number: isOnline && navigator.onLine ? makeInvoiceNumber(invoices) : '',
      issue_date: payload.issueDate || today(),
      due_date: payload.dueDate,
      currency: normalizeCurrencyCode(payload.currency || currentCompany?.currency || 'USD'),
      status: 'sent',
      notes: payload.notes,
      payment_terms: payload.paymentTerms ?? '',
      tax_country: (taxCountries.some(({ code }) => code === payload.taxCountry) ? payload.taxCountry : 'DE') as TaxCountryCode,
      tax_type: payload.taxType === 'reduced' || payload.taxType === 'none' ? payload.taxType : 'standard',
      payment_method: 'bank_transfer',
      amount_paid: '',
      split_payment: false,
      payments: [],
      items: calculateItems(payload.items.map((item) => ({
        id: item.id,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate,
        unit: item.unit ?? '',
        line_total: 0,
      }))).items,
    })
    setShowForm(true)
  }

  const discardLocalInvoiceDraft = async (draft: OfflineInvoiceDraft) => {
    if (!userId || !currentCompany || !window.confirm(t('offline.invoice.discardConfirm'))) return
    try {
      await localDraftWriteRef.current
      await deleteOfflineInvoiceDraft(userId, currentCompany.id, draft.localId)
      setInvoiceLocalDrafts((current) => current.filter((item) => item.localId !== draft.localId))
      if (invoiceLocalDraftId === draft.localId) resetForm()
      await refreshDrafts()
    } catch {
      reportStorageUnavailable()
      setErrorMessage(t('offline.invoice.storageFailed'))
    }
  }

  // Deep links can open the form before workspace defaults arrive.
  useEffect(() => {
    if (!showForm || editingInvoice || reviewingLocalDraft || termsEdited.current || !companyLegalDetails) return
    const terms = companyLegalDetails.payment_terms ?? ''
    setFormData(current => current.payment_terms === terms ? current : { ...current, payment_terms: terms })
  }, [showForm, editingInvoice, reviewingLocalDraft, companyLegalDetails])

  const editorValues = showForm ? JSON.stringify([formData, overrides, quickClient]) : ''
  const initialValues = useRef<string | null>(null)
  useEffect(() => {
    if (!showForm) {
      initialValues.current = null
      return
    }
    if (initialValues.current === null) {
      initialValues.current = editorValues
      editorHeading.current?.focus()
      editorHeading.current?.scrollIntoView({ block: 'start' })
    }
    if (!editingInvoice || editorValues === initialValues.current) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [showForm, editingInvoice, editorValues])

  useEffect(() => {
    if (errorMessage && showForm) editorError.current?.focus()
  }, [errorMessage, showForm])

  const closeInvoiceForm = async () => {
    if (saving || (editingInvoice && initialValues.current !== editorValues && !window.confirm(discardLabel))) return
    if (showForm && invoiceLocalDraftId && !editingInvoice) {
      try {
        await saveCurrentInvoiceLocally()
      } catch {
        if (!isOnline || !navigator.onLine) return
      }
    }
    resetForm()
  }

  const loadInvoices = useCallback(async () => {
    if (!currentCompany) {
      setLoading(false)
      return
    }

    try {
      setLoading(true)
      setErrorMessage('')
      setFormData((prev) => ({ ...prev, currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD') }))

      const baseExtendedInvoiceQuery = supabase
        .from('invoices')
        .select('*, clients(id, name, email, phone, client_company, street, house_number, postal_code, city, country, tax_number, vat_id), invoice_items(*)')
        .eq('company_id', currentCompany.id)
        .order('created_at', { ascending: false })
      const extendedInvoiceQuery = requestedClientId
        ? baseExtendedInvoiceQuery.eq('client_id', requestedClientId)
        : baseExtendedInvoiceQuery
      const extendedClientQuery = supabase
        .from('clients')
        .select('id, name, email, phone, client_company, street, house_number, postal_code, city, country, tax_number, vat_id')
        .eq('company_id', currentCompany.id)
        .order('name', { ascending: true })

      let [invoiceRes, clientRes]: Array<{
        data: unknown[] | null
        error: { code?: string; message?: string } | null
      }> = await Promise.all([
        extendedInvoiceQuery,
        extendedClientQuery,
      ])
      const productRes = await supabase
        .from('products')
        .select('id, name, sku, selling_price, currency, current_stock')
        .eq('company_id', currentCompany.id)
        .eq('status', 'active')
        .order('name', { ascending: true })

      if (
        (invoiceRes.error && ['42703', 'PGRST204', 'PGRST205'].includes(invoiceRes.error.code ?? '')) ||
        (clientRes.error && ['42703', 'PGRST204', 'PGRST205'].includes(clientRes.error.code ?? ''))
      ) {
        setSupportsClientDetails(false)
        ;[invoiceRes, clientRes] = await Promise.all([
          (requestedClientId ? supabase
            .from('invoices')
            .select('*, clients(id, name, email, phone, client_company, vat_id), invoice_items(*)')
            .eq('company_id', currentCompany.id)
            .eq('client_id', requestedClientId)
            .order('created_at', { ascending: false }) : supabase
            .from('invoices')
            .select('*, clients(id, name, email, phone, client_company, vat_id), invoice_items(*)')
            .eq('company_id', currentCompany.id)
            .order('created_at', { ascending: false })),
          supabase
            .from('clients')
            .select('id, name, email, phone, client_company, vat_id')
            .eq('company_id', currentCompany.id)
            .order('name', { ascending: true }),
        ])
      } else {
        setSupportsClientDetails(true)
      }

      if (invoiceRes.error) throw invoiceRes.error
      if (clientRes.error) throw clientRes.error
      if (productRes.error && !['42P01', 'PGRST205'].includes(productRes.error.code ?? '')) throw productRes.error

      const eligibility = await supabase.rpc('manageable_invoice_ids', { p_company: currentCompany.id })
      const manageable = new Set<string>(eligibility.error ? [] : eligibility.data ?? [])
      setLoadedInvoiceWorkspace(currentCompany.id)
      setInvoices(((invoiceRes.data ?? []) as InvoiceRecord[]).map((invoice) => ({
        ...invoice,
        manageable: manageable.has(invoice.id),
        clients: invoice.clients
          ? {
            ...invoice.clients,
            street: invoice.clients.street ?? null,
            house_number: invoice.clients.house_number ?? null,
            postal_code: invoice.clients.postal_code ?? null,
            city: invoice.clients.city ?? null,
            country: invoice.clients.country ?? null,
            tax_number: invoice.clients.tax_number ?? null,
            vat_id: invoice.clients.vat_id ?? null,
          }
          : null,
        subtotal: Number(invoice.subtotal),
        tax_amount: Number(invoice.tax_amount),
        total: Number(invoice.total),
        invoice_items: (invoice.invoice_items ?? []).map((item) => ({
          ...item,
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          tax_rate: Number(item.tax_rate),
          line_total: Number(item.line_total),
        })),
      })))
      setClients(((clientRes.data ?? []) as ClientOption[]).map((client) => ({
        ...client,
        street: client.street ?? null,
        house_number: client.house_number ?? null,
        postal_code: client.postal_code ?? null,
        city: client.city ?? null,
        country: client.country ?? null,
        tax_number: client.tax_number ?? null,
        vat_id: client.vat_id ?? null,
      })))
      setProducts(((productRes.data ?? []) as ProductOption[]).map((product) => ({
        ...product,
        selling_price: product.selling_price === null ? null : Number(product.selling_price),
        current_stock: Number(product.current_stock),
      })))
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to load invoices')
    } finally {
      setLoading(false)
    }
  }, [currentCompany, requestedClientId, supabase])

  useEffect(() => {
    void loadInvoices()
  }, [loadInvoices])

  useEffect(() => {
    if (!requestedGenericCreate) {
      consumedQuickCreateRef.current = false
      return
    }
    if (loading || !currentCompany || consumedQuickCreateRef.current) return
    consumedQuickCreateRef.current = true
    openCreateForm()
    router.replace('/app/invoices', { scroll: false })
  }, [currentCompany, loading, openCreateForm, requestedGenericCreate, router])

  useEffect(() => {
    const clientId = searchParams.get('clientId') ?? ''
    if (!createForClientRequested || !clientId || prefilledClientId === clientId || clients.length === 0) return
    if (!clients.some((client) => client.id === clientId)) {
      setPrefilledClientId(clientId)
      return
    }

    setEditingInvoice(null)
    setOverrides(null)
    const canSaveOnline = isOnline && navigator.onLine
    setInvoiceLocalDraftId(crypto.randomUUID())
    setInvoiceDraftWorkspaceId(currentCompany?.id ?? null)
    setReviewingLocalDraft(!canSaveOnline)
    quickClientLocalId.current = null
    setSourceContractId('')
    setSourceContractClientId('')
    setFormData((current) => ({
      ...current,
      client_id: clientId,
      invoice_number: canSaveOnline ? makeInvoiceNumber(invoices) : '',
      currency: normalizeCurrencyCode(currentCompany?.currency ?? current.currency),
      payment_terms: companyLegalDetails?.payment_terms ?? '',
    }))
    setQuickClient({ name: '', phone: '', interested_in: '' })
    setShowForm(true)
    setPrefilledClientId(clientId)
  }, [clients, companyLegalDetails?.payment_terms, createForClientRequested, currentCompany?.currency, currentCompany?.id, invoices, isOnline, prefilledClientId, searchParams])

  useEffect(() => {
    setSelectedInvoiceIds(new Set())
  }, [currentCompany?.id, requestedClientId])

  useEffect(() => {
    const contractId = searchParams.get('contractId') ?? ''
    if (!contractId || !currentCompany || prefilledContractId === contractId) return

    const loadContractPrefill = async () => {
      const { data, error } = await supabase
        .from('contracts')
        .select('id, company_id, client_id, reference, title, terms_snapshot')
        .eq('company_id', currentCompany.id)
        .eq('id', contractId)
        .maybeSingle()

      if (error) {
        setErrorMessage(error.code === '42P01' || error.code === 'PGRST205'
          ? t('contracts.databaseRequired')
          : t('invoices.contractPrefillFailed'))
        setPrefilledContractId(contractId)
        return
      }

      if (!data) {
        setErrorMessage(t('invoices.contractPrefillFailed'))
        setPrefilledContractId(contractId)
        return
      }

      const contract = data as ContractPrefillRow
      const terms = contract.terms_snapshot ?? {}
      const amount = Number(terms.price ?? 0)
      const currency = normalizeCurrencyCode(String(terms.currency ?? currentCompany.currency ?? 'USD'))
      const canSaveOnline = isOnline && navigator.onLine
      const paymentSchedule = typeof terms.paymentSchedule === 'string' ? terms.paymentSchedule.trim() : ''
      const description = [
        contract.reference,
        contract.title,
        typeof terms.projectDescription === 'string' ? terms.projectDescription : '',
      ].filter(Boolean).join(' - ')

      setSourceContractId(contract.id)
      setSourceContractClientId(contract.client_id ?? '')
      setEditingInvoice(null)
      setOverrides(null)
      setInvoiceLocalDraftId(crypto.randomUUID())
      setInvoiceDraftWorkspaceId(currentCompany.id)
      setReviewingLocalDraft(!canSaveOnline)
      quickClientLocalId.current = null
      setFormData({
        client_id: contract.client_id ?? '',
        invoice_number: canSaveOnline ? makeInvoiceNumber(invoices) : '',
        issue_date: today(),
        due_date: '',
        currency,
        status: 'draft',
        notes: [
          contract.reference ? `${t('contracts.reference')}: ${contract.reference}` : '',
          paymentSchedule ? `${t('contracts.field.paymentSchedule')}: ${paymentSchedule}` : '',
        ].filter(Boolean).join('\n'),
        payment_terms: companyLegalDetails?.payment_terms ?? '',
        tax_country: 'DE',
        tax_type: 'standard',
        payment_method: 'bank_transfer',
        amount_paid: '',
        split_payment: false,
        payments: [],
        items: [{
          ...newItem(getTaxRate('DE', 'standard')),
          description: description || t('invoices.contractLineItem'),
          unit_price: Number.isFinite(amount) && amount > 0 ? amount : 0,
        }],
      })
      setQuickClient({ name: '', phone: '', interested_in: '' })
      setShowForm(true)
      setPrefilledContractId(contractId)
      setMessage(t('invoices.contractPrefilled'))
    }

    void loadContractPrefill()
  }, [companyLegalDetails?.payment_terms, currentCompany, invoices, isOnline, prefilledContractId, searchParams, supabase, t])

  const updateItem = (index: number, updates: Partial<InvoiceItem>) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.map((item, itemIndex) => itemIndex === index ? { ...item, ...updates } : item),
    }))
  }

  const removeItem = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.length === 1 ? prev.items : prev.items.filter((_, itemIndex) => itemIndex !== index),
    }))
  }

  const applyProductToItem = (index: number, productId: string) => {
    const product = products.find((item) => item.id === productId)
    if (!product) return

    updateItem(index, {
      description: product.name,
      unit_price: Number(product.selling_price ?? 0),
    })
  }

  const handleEdit = useCallback((invoice: InvoiceRecord) => {
    const invoiceItems = invoice.invoice_items && invoice.invoice_items.length > 0
      ? invoice.invoice_items
      : [newItem(getTaxRate('DE', 'standard'))]
    setEditingInvoice(invoice)
    setOverrides((invoice.status === 'draft' || invoice.manageable) && invoice.seller_snapshot?.draftSender
      ? invoiceParties(invoice.seller_snapshot.draftSender, invoice.buyer_snapshot?.draftBuyer) : null)
    setInvoiceLocalDraftId(null)
    setInvoiceDraftWorkspaceId(null)
    setReviewingLocalDraft(false)
    setSourceContractId(invoice.contract_id ?? '')
    setSourceContractClientId(invoice.contract_id ? invoice.client_id ?? '' : '')
    const paymentMeta = loadInvoicePaymentMeta(invoice.id)
    setFormData({
      client_id: invoice.client_id ?? '',
      invoice_number: invoice.invoice_number,
      issue_date: invoice.issue_date,
      due_date: invoice.due_date ?? '',
      currency: normalizeCurrencyCode(invoice.currency),
      status: invoice.status,
      notes: invoice.notes ?? '',
      payment_terms: invoice.payment_terms ?? '',
      tax_country: 'DE',
      tax_type: 'standard',
      payment_method: paymentMeta.method,
      amount_paid: paymentMeta.amountPaid,
      split_payment: paymentMeta.splitPayment,
      payments: paymentMeta.payments.length > 0 ? paymentMeta.payments : [newPaymentAllocation('cash'), newPaymentAllocation('card'), newPaymentAllocation('bank_transfer')],
      items: invoiceItems,
    })
    setShowForm(true)
  }, [])

  useEffect(() => {
    if (!requestedInvoiceId || loading || !currentCompany?.id || loadedInvoiceWorkspace !== currentCompany.id) return
    const requestKey = `${currentCompany?.id ?? ''}:${requestedInvoiceId}`
    if (openedNotificationInvoiceRef.current === requestKey) return
    openedNotificationInvoiceRef.current = requestKey
    const invoice = invoices.find((item) => item.id === requestedInvoiceId)
    if (invoice) handleEdit(invoice)
    else setErrorMessage(getNotificationCenterText(locale, 'invoice_not_found'))
    router.replace('/app/invoices', { scroll: false })
  }, [currentCompany?.id, handleEdit, invoices, loadedInvoiceWorkspace, loading, locale, requestedInvoiceId, router])

  const refreshParties = async (confirm: (next: typeof parties, terms: string) => boolean) => {
    if (!currentCompany || isFinalizedInvoice || refreshing || saving) return
    setRefreshing(true)
    try {
      const response = await fetch('/api/workspaces/legal?companyId=' + encodeURIComponent(currentCompany.id), { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const { legal } = await response.json()
      if (!legal) throw new Error()
      const customer = formData.client_id ? await supabase.from('clients')
        .select('id,name,email,phone,client_company,street,house_number,postal_code,city,country,tax_number,vat_id')
        .eq('company_id', currentCompany.id).eq('id', formData.client_id).single() : null
      if (customer && !customer.data) throw new Error()
      const next = invoiceParties(legal, customer?.data)
      if (!confirm(next, legal.payment_terms ?? '')) return
      setOverrides(next)
      setCompanyLegalDetails(legal)
      if (customer?.data) setClients(rows => rows.map(c => c.id === customer.data.id ? customer.data : c))
      setFormData(previous => ({ ...previous, payment_terms: legal.payment_terms ?? '' }))
      setErrorMessage('')
    } catch { setErrorMessage(t('workspaceLegal.loadFailed')) }
    finally { setRefreshing(false) }
  }

  const validateInvoice = (formData: InvoiceFormState) => {
    if (isFinalizedInvoice) {
      if (formData.status !== 'paid' || editingInvoice?.status === 'paid') return ''
      const paidCents = toCents(formData.amount_paid || invoiceTotalForPayment)
      if (paidCents <= 0) return t('invoices.validation.amountPaidRequired')
      if (paidCents !== toCents(invoiceTotalForPayment)) return t('invoices.validation.paidTotalMismatch')
      if (formData.split_payment) {
        const paymentCents = formData.payments.reduce((sum, payment) => sum + toCents(payment.amount), 0)
        if (formData.payments.some((payment) => toCents(payment.amount) < 0)) return t('invoices.validation.paymentNegative')
        if (paymentCents !== paidCents) return t('invoices.validation.splitMismatch')
      }
      return ''
    }
    if (!formData.invoice_number.trim()) return t('invoices.validation.invoiceNumberRequired')
    if (!formData.issue_date) return t('invoices.validation.issueDateRequired')
    if (formData.items.some((item) => !item.description.trim())) return t('invoices.validation.itemDescriptionRequired')
    if (sourceContractId && sourceContractClientId && formData.client_id !== sourceContractClientId) {
      return t('invoices.validation.contractClientMismatch')
    }
    if (formData.status === 'paid') {
      const paidCents = toCents(formData.amount_paid || invoiceTotalForPayment)
      if (paidCents <= 0) return t('invoices.validation.amountPaidRequired')
      if (paidCents !== toCents(invoiceTotalForPayment)) return t('invoices.validation.paidTotalMismatch')
      if (formData.split_payment) {
        const paymentCents = formData.payments.reduce((sum, payment) => sum + toCents(payment.amount), 0)
        if (formData.payments.some((payment) => toCents(payment.amount) < 0)) return t('invoices.validation.paymentNegative')
        if (paymentCents !== paidCents) return t('invoices.validation.splitMismatch')
      }
    }
    return ''
  }

  const saveInvoicePayments = async (invoiceId: string, total: number) => {
    if (formData.status !== 'paid') return true

    const amountPaid = formData.amount_paid.trim() || String(total)
    const paymentsToSave = formData.split_payment
      ? formData.payments
        .filter((payment) => toCents(payment.amount) > 0)
        .map((payment) => ({
          method: payment.method,
          amount: Number((toCents(payment.amount) / 100).toFixed(2)),
          paid_at: payment.paid_at || formData.issue_date,
          reference: payment.reference?.trim() || null,
          notes: payment.notes?.trim() || null,
        }))
      : [{
        method: formData.payment_method,
        amount: Number((toCents(amountPaid) / 100).toFixed(2)),
        paid_at: formData.issue_date,
        reference: null,
        notes: null,
      }]

    saveInvoicePaymentMeta(invoiceId, {
      method: formData.payment_method,
      amountPaid,
      splitPayment: formData.split_payment,
      payments: paymentsToSave,
    })

    const { error: deleteError } = await supabase
      .from('invoice_payments')
      .delete()
      .eq('invoice_id', invoiceId)

    if (isMissingOptionalColumn(deleteError) || deleteError?.code === '42P01') {
      return false
    }

    if (deleteError) throw deleteError
    if (paymentsToSave.length === 0) return true

    const { error: insertError } = await supabase
      .from('invoice_payments')
      .insert(paymentsToSave.map((payment) => ({
        invoice_id: invoiceId,
        company_id: currentCompany?.id,
        method: payment.method,
        amount: payment.amount,
        currency: normalizeCurrencyCode(formData.currency),
        paid_at: payment.paid_at,
        reference: payment.reference,
        notes: payment.notes,
      })))

    if (isMissingOptionalColumn(insertError) || insertError?.code === '42P01') {
      return false
    }

    if (insertError) throw insertError
    return true
  }

  const editorModel = (formData: InvoiceFormState, totals: ReturnType<typeof calculateItems>, snapshotClient: ClientOption | null) =>
    createInvoiceDocumentModel({
      id: editingInvoice?.id ?? 'new-invoice',
      invoice_number: formData.invoice_number.trim(),
      status: formData.status,
      issue_date: formData.issue_date,
      due_date: formData.due_date || null,
      currency: normalizeCurrencyCode(formData.currency),
      notes: formData.notes.trim() || null,
      payment_terms: formData.payment_terms.trim() || null,
      subtotal: totals.subtotal,
      tax_amount: totals.taxAmount,
      total: totals.total,
      invoice_items: totals.items,
      clients: snapshotClient,
    }, {
      seller: presentSeller(parties.sender),
      issuerProfile: issuerProfile?.userId === userId ? { name: issuerProfile.name, email: issuerProfile.email } : null,
      showIssuer: includeIssuerDetails,
      buyerAddressLines: getClientAddressLines(snapshotClient, locale),
      buyerVisibleFields: buyerPrintPresentation,
      paymentTerms: formData.payment_terms.trim() || null,
      payment: {
        method: formData.payment_method,
        amountPaid: Number(formData.amount_paid || invoiceTotalForPayment),
        splitPayment: formData.split_payment,
        allocations: formData.payments.map((payment) => ({
          method: payment.method,
          amount: Number(payment.amount || 0),
          reference: payment.reference?.trim() || null,
        })),
        groupAllocations: false,
        repeatBankDetails: true,
      },
    })

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || submitting.current) return
    const intent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
    const status = canChooseIssue && (intent === 'draft' || intent === 'sent') ? intent : formData.status
    submitting.current = true
    try {
      await saveInvoice({ ...formData, status })
    } finally {
      submitting.current = false
    }
  }

  const saveInvoice = async (formData: InvoiceFormState) => {
    setMessage('')
    setErrorMessage('')

    if (!isOnline || !navigator.onLine) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }

    if (!currentCompany) {
      setErrorMessage('Create or select a workspace first.')
      return
    }
    if (formData.status !== 'draft' && !editingInvoice?.document_snapshot && (!companyLegalLoaded || !companyBrandingLoaded)) {
      setErrorMessage(t('workspaceLegal.loading'))
      return
    }
    if ((editingInvoice?.company_id ?? invoiceDraftWorkspaceId) !== currentCompany.id) {
      setErrorMessage(t('offline.invoice.workspaceMismatch'))
      return
    }

    if (refreshing) return
    if (!isFinalizedInvoice && ((!companyLegalDetails && !overrides) ||
      (formData.client_id && (parties.buyer.id !== formData.client_id || !parties.buyer.name.trim())))) {
      setErrorMessage(t('workspaceLegal.loadFailed'))
      return
    }
    const validationError = validateInvoice(formData)
    if (validationError) {
      setErrorMessage(validationError)
      return
    }

    setSaving(true)
    const localDraftIdForSave = editingInvoice ? null : invoiceLocalDraftId
    const localDraftIdToDelete = editingInvoice ? null : invoiceLocalDraftId

    let clientId = formData.client_id || null
    let snapshotClient: ClientOption | null = clientId && parties.buyer.id === clientId ? parties.buyer : null

    if (!clientId && quickClient.name.trim()) {
      try {
        const stableClientId = quickClientLocalId.current ?? (quickClientLocalId.current = crypto.randomUUID())
        let { data: createdClient, error: clientCreateError } = await supabase
          .from('clients')
          .insert({
            id: stableClientId,
            company_id: currentCompany.id,
            name: quickClient.name.trim(),
            phone: quickClient.phone.trim() || null,
            interested_in: quickClient.interested_in.trim() || null,
            status: 'client',
          })
          .select('id')
          .single()

        if (clientCreateError?.code === '23505') {
          const existingClient = await supabase
            .from('clients')
            .select('id')
            .eq('id', stableClientId)
            .eq('company_id', currentCompany.id)
            .maybeSingle()
          if (!existingClient.error && existingClient.data) {
            createdClient = existingClient.data
            clientCreateError = null
          }
        }

        if (clientCreateError) {
          setErrorMessage(clientCreateError.message)
          setSaving(false)
          return
        }
        if (!createdClient) {
          setErrorMessage(t('invoices.saveFailed'))
          setSaving(false)
          return
        }

        clientId = createdClient.id
        snapshotClient = {
          id: createdClient.id,
          name: quickClient.name.trim(),
          phone: quickClient.phone.trim() || null,
          email: null,
          client_company: null,
          street: null,
          house_number: null,
          postal_code: null,
          city: null,
          country: null,
          tax_number: null,
          vat_id: null,
        }
        setClients((current) => [...current, snapshotClient!].sort((left, right) => left.name.localeCompare(right.name)))
      } catch {
        setErrorMessage(reviewingLocalDraft ? t('offline.invoice.saveFailed') : t('invoices.saveFailed'))
        setSaving(false)
        return
      }
    }

    const totals = calculateItems(formData.items)
    const shouldSnapshotPaidIncome = formData.status === 'paid'
      && (!editingInvoice || editingInvoice.status !== 'paid')
    let paidIncomeSnapshot: TransactionFxSnapshot | null = null
    let existingPaidIncomeId: string | null = null
    let paidIncomeSnapshotUnavailable = false
    if (shouldSnapshotPaidIncome && editingInvoice?.id) {
      const existingPaidIncome = await supabase
        .from('incomes')
        .select('id')
        .eq('company_id', currentCompany.id)
        .eq('invoice_id', editingInvoice.id)
        .maybeSingle()
      if (existingPaidIncome.error) {
        setErrorMessage(t('invoices.saveFailed'))
        setSaving(false)
        return
      }
      existingPaidIncomeId = existingPaidIncome.data?.id ?? null
    }
    if (shouldSnapshotPaidIncome && !existingPaidIncomeId) {
      try {
        paidIncomeSnapshot = await createTransactionFxSnapshot(
          invoiceTotalForPayment,
          formData.currency,
          currentCompany.currency ?? 'USD'
        )
      } catch {
        paidIncomeSnapshotUnavailable = true
      }
    }
    const invoicePayload: Record<string, unknown> = {
      ...(localDraftIdForSave ? { id: localDraftIdForSave } : {}),
      company_id: currentCompany.id,
      client_id: clientId,
      invoice_number: formData.invoice_number.trim(),
      issue_date: formData.issue_date,
      due_date: formData.due_date || null,
      currency: normalizeCurrencyCode(formData.currency),
      subtotal: totals.subtotal,
      tax_amount: totals.taxAmount,
      total: totals.total,
      status: formData.status,
      notes: formData.notes.trim() || null,
      payment_terms: formData.payment_terms.trim() || null,
      updated_at: new Date().toISOString(),
    }
    if (sourceContractId) {
      invoicePayload.contract_id = sourceContractId
    }
    if (!isFinalizedInvoice) {
      invoicePayload.seller_snapshot = { draftSender: parties.sender }
      invoicePayload.buyer_snapshot = snapshotClient ? { draftBuyer: snapshotClient } : null
    }

    // Capture only when a draft is first issued; never backfill an older finalized invoice.
    const captureDocumentSnapshot = formData.status !== 'draft'
      && !editingInvoice?.document_snapshot
      && (!editingInvoice || editingInvoice.status === 'draft')
    if (captureDocumentSnapshot || revising) {
      const snapshotModel = editorModel(formData, totals, snapshotClient)
      invoicePayload.document_snapshot = createInvoiceDocumentSnapshot(snapshotModel, new Date().toISOString())
    }

    const invoicePayloadToSave: Record<string, unknown> | null = isFinalizedInvoice
      ? invoiceUpdateForFinalized(editingInvoice!, formData.status, new Date().toISOString())
      : { ...invoicePayload, status: 'draft' }
    if (!invoicePayloadToSave) {
      setErrorMessage(t('invoices.saveFailed'))
      setSaving(false)
      return
    }
    if (!isFinalizedInvoice) delete invoicePayloadToSave.document_snapshot

    try {
      let contractLinkFallback = false
      let invoiceItemsAlreadySaved = false
      let invoiceAlreadyFinalized = isFinalizedInvoice
      const saveInvoiceRecord = async (payloadToSave: Record<string, unknown>) => {
        if (editingInvoice && revising) {
          const { error } = await supabase.rpc('manage_saved_invoice', {
            p_company: currentCompany.id, p_id: editingInvoice.id, p_updated: editingInvoice.updated_at,
            p_action: 'update', p_invoice: invoicePayload,
            p_items: totals.items.map(item => ({
              description: item.description.trim(), quantity: item.quantity, unit_price: item.unit_price,
              tax_rate: item.tax_rate, line_total: item.line_total, unit: item.unit?.trim() || null,
            })),
          })
          return { invoiceId: editingInvoice.id, error, alreadyFinalized: true }
        }
        if (editingInvoice) {
          let updateQuery = supabase
            .from('invoices')
            .update(payloadToSave)
            .eq('id', editingInvoice.id)
            .eq('company_id', currentCompany.id)
            .eq('status', editingInvoice.status)

          if (!isFinalizedInvoice) {
            updateQuery = updateQuery.is('document_snapshot', null).is('issued_at', null)
          }

          const { data: updatedInvoice, error } = await updateQuery.select('id').maybeSingle()
          if (!error && !updatedInvoice) {
            return {
              invoiceId: editingInvoice.id,
              error: new Error(t('invoices.saveFailed')),
              alreadyFinalized: isFinalizedInvoice,
            }
          }

          return { invoiceId: editingInvoice.id, error, alreadyFinalized: isFinalizedInvoice }
        }

        const { data, error } = await supabase
          .from('invoices')
          .insert(payloadToSave)
          .select('id')
          .single()

        if (error?.code === '23505' && localDraftIdForSave) {
          const existing = await supabase
            .from('invoices')
            .select('id, company_id, client_id, invoice_number, currency, subtotal, tax_amount, total, status, issue_date, due_date, notes, payment_terms, document_snapshot, issued_at, seller_snapshot, buyer_snapshot')
            .eq('id', localDraftIdForSave)
            .eq('company_id', currentCompany.id)
            .maybeSingle()
          if (!existing.error && existing.data) {
            const sameInvoice = existing.data.invoice_number === formData.invoice_number.trim()
              && JSON.stringify(invoiceParties(existing.data.seller_snapshot?.draftSender, existing.data.buyer_snapshot?.draftBuyer))
                === JSON.stringify(invoiceParties(parties.sender, snapshotClient))
              && existing.data.client_id === clientId
              && existing.data.currency === normalizeCurrencyCode(formData.currency)
              && Number(existing.data.subtotal) === totals.subtotal
              && Number(existing.data.tax_amount) === totals.taxAmount
              && Number(existing.data.total) === totals.total
              && (existing.data.status === formData.status || (existing.data.status === 'draft' && formData.status !== 'draft'))
              && existing.data.issue_date === formData.issue_date
              && (existing.data.due_date ?? null) === (formData.due_date || null)
              && (existing.data.notes ?? null) === (formData.notes.trim() || null)
              && (existing.data.payment_terms ?? null) === (formData.payment_terms.trim() || null)
            if (sameInvoice) {
              const existingItems = await supabase
                .from('invoice_items')
                .select('description, quantity, unit_price, tax_rate, line_total, unit')
                .eq('invoice_id', localDraftIdForSave)
              if (existingItems.error) return { invoiceId: undefined, error: existingItems.error }
              const itemsMatch = existingItems.data?.length === totals.items.length
                && totals.items.every((item, index) => {
                  const saved = existingItems.data?.[index]
                  return Boolean(saved)
                    && saved.description === item.description.trim()
                    && Number(saved.quantity) === item.quantity
                    && Number(saved.unit_price) === item.unit_price
                    && Number(saved.tax_rate) === item.tax_rate
                    && Number(saved.line_total) === item.line_total
                    && (saved.unit ?? '') === (item.unit?.trim() ?? '')
                })
              if ((existingItems.data?.length ?? 0) === 0 || itemsMatch) {
                invoiceItemsAlreadySaved = itemsMatch
                invoiceAlreadyFinalized = isInvoiceFinalized(existing.data)
                return { invoiceId: localDraftIdForSave, error: null, alreadyFinalized: invoiceAlreadyFinalized }
              }
            }
          }
        }

        return { invoiceId: data?.id as string | undefined, error, alreadyFinalized: false }
      }

      let saveResult = await saveInvoiceRecord(invoicePayloadToSave)
      if (saveResult.error && sourceContractId && isMissingOptionalColumn(saveResult.error)) {
        const fallbackPayload = { ...invoicePayloadToSave }
        delete fallbackPayload.contract_id
        saveResult = await saveInvoiceRecord(fallbackPayload)
        if (!saveResult.error) contractLinkFallback = true
      }
      if (saveResult.error) throw saveResult.error

      const invoiceId = saveResult.invoiceId
      if (!invoiceId) throw new Error(t('invoices.saveFailed'))
      invoiceAlreadyFinalized = saveResult.alreadyFinalized
      const reusedExistingFinalizedInvoice = invoiceAlreadyFinalized && !editingInvoice

      if (editingInvoice && !invoiceAlreadyFinalized && !invoiceItemsAlreadySaved) {
        const { error: deleteItemsError } = await supabase
          .from('invoice_items')
          .delete()
          .eq('invoice_id', editingInvoice.id)
        if (deleteItemsError) throw deleteItemsError
      }

      const itemPayload = totals.items.map((item) => ({
        invoice_id: invoiceId,
        description: item.description.trim(),
        quantity: item.quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate,
        line_total: item.line_total,
        unit: item.unit?.trim() || null,
      }))

      if (!invoiceAlreadyFinalized && !invoiceItemsAlreadySaved) {
        const { error: itemError } = await supabase.from('invoice_items').insert(itemPayload)
        if (itemError) throw itemError
      }

      if (!invoiceAlreadyFinalized && formData.status !== 'draft') {
        const finalizationPayload: Record<string, unknown> = {
          status: formData.status,
          updated_at: new Date().toISOString(),
        }
        if (invoicePayload.document_snapshot) {
          finalizationPayload.document_snapshot = invoicePayload.document_snapshot
          finalizationPayload.issued_at = (invoicePayload.document_snapshot as InvoiceDocumentSnapshot).capturedAt
        }
        const { data: finalizedInvoice, error: finalizeError } = await supabase
          .from('invoices')
          .update(finalizationPayload)
          .eq('id', invoiceId)
          .eq('company_id', currentCompany.id)
          .eq('status', 'draft')
          .select('id')
          .maybeSingle()
        if (finalizeError) throw finalizeError
        if (!finalizedInvoice) throw new Error(t('invoices.saveFailed'))
      }

      const paymentsSaved = shouldRecordInvoicePayments(editingInvoice?.status ?? null, formData.status, !editingInvoice, reusedExistingFinalizedInvoice)
        ? await saveInvoicePayments(invoiceId, invoiceTotalForPayment)
        : true

      let nextSuccessMessage = !paymentsSaved
        ? `${editingInvoice ? t('invoices.updated') : t('invoices.created')} ${t('invoices.paymentMigrationRequired')}`
        : contractLinkFallback
        ? `${editingInvoice ? t('invoices.updated') : t('invoices.created')} ${t('invoices.contractLinkMigrationRequired')}`
        : editingInvoice ? t('invoices.updated') : t('invoices.created')

      if (shouldSnapshotPaidIncome && !reusedExistingFinalizedInvoice) {
        const clientName = clients.find((client) => client.id === clientId)?.name
        const itemNames = totals.items.map((item) => item.description.trim()).filter(Boolean).join(', ')
        const transactionTitle = itemNames || clientName || formData.invoice_number.trim()
        const rpcResult = await supabase.rpc('record_paid_invoice_income', {
          p_invoice_id: invoiceId,
          p_title: transactionTitle,
        })

        if (rpcResult.error && !['42883', 'PGRST202'].includes(rpcResult.error.code ?? '')) {
          throw rpcResult.error
        }

        if (rpcResult.error) {
          let existingIncome = await supabase
            .from('incomes')
            .select('id')
            .eq('company_id', currentCompany.id)
            .eq('invoice_id', invoiceId)
            .maybeSingle()

          if (isMissingOptionalColumn(existingIncome.error)) {
            existingIncome = await supabase
              .from('incomes')
              .select('id')
              .eq('company_id', currentCompany.id)
              .eq('description', `Invoice ${formData.invoice_number.trim()} paid`)
              .maybeSingle()
          } else if (!existingIncome.error && !existingIncome.data) {
            existingIncome = await supabase
              .from('incomes')
              .select('id')
              .eq('company_id', currentCompany.id)
              .eq('description', `Invoice ${formData.invoice_number.trim()} paid`)
              .maybeSingle()
          }

          if (existingIncome.error) throw existingIncome.error
          if (!existingIncome.data) {
            const incomePayload = {
              company_id: currentCompany.id,
              title: transactionTitle,
              description: `Invoice ${formData.invoice_number.trim()} paid`,
              category: 'Invoice Payment',
              amount: invoiceTotalForPayment,
              currency: normalizeCurrencyCode(formData.currency),
              date: formData.issue_date,
              client_id: clientId,
              invoice_id: invoiceId,
              reference: formData.invoice_number.trim(),
              payment_method: formData.split_payment ? null : formData.payment_method,
              ...(paidIncomeSnapshot ?? {}),
            }

            let { error: incomeError } = await supabase.from('incomes').insert(incomePayload)
            let accountingFallback = false
            let snapshotFallback = false
            if (isMissingOptionalColumn(incomeError) && paidIncomeSnapshot) {
              const fallback = await supabase.from('incomes').insert(stripTransactionFxSnapshot(incomePayload))
              incomeError = fallback.error
              snapshotFallback = !incomeError
              if (snapshotFallback) paidIncomeSnapshotUnavailable = true
            }
            if (isMissingOptionalColumn(incomeError)) {
              const fallback = await supabase.from('incomes').insert(stripOptionalAccountingFields(stripTransactionFxSnapshot(incomePayload)))
              incomeError = fallback.error
              accountingFallback = !incomeError
            }
            if (incomeError?.code !== '23505') {
              if (incomeError) throw incomeError
              nextSuccessMessage = accountingFallback
                ? `${t('invoices.paidIncomeRecorded')} ${t('income.accountingFieldsMigrationRequired')}`
                : t('invoices.paidIncomeRecorded')
            }
          }
        } else {
          if (paidIncomeSnapshot && !existingPaidIncomeId) {
            const { error: snapshotError } = await supabase
              .from('incomes')
              .update(paidIncomeSnapshot)
              .eq('company_id', currentCompany.id)
              .eq('invoice_id', invoiceId)
            paidIncomeSnapshotUnavailable = Boolean(snapshotError)
            nextSuccessMessage = t('invoices.paidIncomeRecorded')
          } else {
            nextSuccessMessage = t('invoices.paidIncomeRecorded')
          }
        }
        if (paidIncomeSnapshotUnavailable && shouldSnapshotPaidIncome && !existingPaidIncomeId && !reusedExistingFinalizedInvoice) {
          nextSuccessMessage = `${nextSuccessMessage} ${t('currencySnapshot.incomeSnapshotPending')}`
        }
      }

      setMessage(nextSuccessMessage)
      if (localDraftIdToDelete && userId) {
        try {
          await localDraftWriteRef.current
          await deleteOfflineInvoiceDraft(userId, currentCompany.id, localDraftIdToDelete)
          await refreshDrafts()
          await refreshInvoiceDraftList()
        } catch {
          reportStorageUnavailable()
        }
      }
      resetForm()
      await loadInvoices()
    } catch (error) {
      console.error('Invoice save failed', error instanceof Error ? error.name : 'unknown_error')
      setErrorMessage(error instanceof Error && error.message === 'FX_RATE_UNAVAILABLE'
        ? t('currencySnapshot.rateUnavailable')
        : reviewingLocalDraft ? t('offline.invoice.saveFailed') : t('invoices.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (invoice: InvoiceRecord) => {
    if (deleting || !currentCompany || invoice.company_id !== currentCompany.id) return
    const saved = invoice.manageable && cashInactive
    if (!saved && !canDeleteInvoice(invoice)) return
    setDeleting(true)
    try {
      const { data, error } = saved ? await supabase.rpc('manage_saved_invoice', {
        p_company: currentCompany.id, p_id: invoice.id, p_updated: invoice.updated_at, p_action: 'delete',
      }) : await supabase.from('invoices')
        .delete()
        .eq('id', invoice.id)
        .eq('company_id', currentCompany.id)
        .eq('status', 'draft')
        .is('document_snapshot', null)
        .is('issued_at', null)
        .select('id').maybeSingle()
      if (error || !data) throw new Error()
      setMessage(t(saved ? 'invoices.savedDeleted' : 'invoices.draftDeleted'))
      if (editingInvoice?.id === invoice.id) resetForm()
      await loadInvoices()
    } catch {
      setErrorMessage(t(saved ? 'invoices.savedDeleteFailed' : 'invoices.draftDeleteFailed'))
    } finally {
      setDeleteInvoice(null)
      setDeleting(false)
    }
  }

  const exportFiles = async (rows: InvoiceRecord[], format: 'pdf' | 'docx' | 'fixed' | 'print') => {
    if (exporting || !rows.length || !currentCompany || rows.some(row => row.company_id !== currentCompany.id)) return
    if (format !== 'print' && !confirmLegacyPresentation(rows)) return
    setExporting(true)
    setErrorMessage('')
    try {
      const models = rows.map(row => buildInvoiceDocument(row, rows.length === 1))
      const { downloadInvoices } = await import('@/lib/invoice-download')
      await downloadInvoices(models, format, intlLocale, t, currencySymbolPosition)
    } catch {
      setErrorMessage(t('common.downloadFailed'))
    } finally {
      setExporting(false)
    }
  }

  const downloadButtons = (rows: InvoiceRecord[]) => (['pdf', 'docx', 'fixed'] as const).map(format => {
    const label = format === 'pdf' ? 'PDF' : format === 'fixed' ? 'Word 1:1' : 'Word'
    return <Button key={format} type="button" variant="outline" size="sm" disabled={exporting || refreshing}
      title={t('common.download') + ' ' + label} onClick={() => void exportFiles(rows, format)}>
      <Download className="h-4 w-4" />{label}
    </Button>
  })

  const handlePrint = (invoice: InvoiceRecord) => {
    if (!confirmLegacyPresentation([invoice])) return
    setPrintingInvoice(invoice)
    setCombinedPrintInvoices([])
    setPrintTemplateDialogOpen(true)
  }

  const runPrint = () => {
    setPrintTemplateDialogOpen(false)
    window.setTimeout(() => {
      const previousTitle = document.title
      document.title = ' '
      window.print()
      window.setTimeout(() => {
        document.title = previousTitle
      }, 500)
    }, 50)
  }

  const downloadElectronicInvoice = async (invoice: InvoiceRecord) => {
    if (!currentCompany || downloadingElectronicInvoiceId) return
    setDownloadingElectronicInvoiceId(invoice.id)
    setErrorMessage('')
    try {
      const response = await fetch(`/api/invoices/${encodeURIComponent(invoice.id)}/electronic-document`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ companyId: currentCompany.id, format: 'xrechnung-ubl' }),
      })
      const result = await response.json().catch(() => null) as { url?: string; error?: string } | null
      if (!response.ok || !result?.url) throw new Error(result?.error || 'electronic_document_download_failed')
      window.location.assign(result.url)
    } catch {
      setErrorMessage(t('common.downloadFailed'))
    } finally {
      setDownloadingElectronicInvoiceId(null)
    }
  }

  const toggleInvoiceSelection = (invoiceId: string) => {
    setSelectedInvoiceIds((current) => {
      const next = new Set(current)
      if (next.has(invoiceId)) {
        next.delete(invoiceId)
      } else {
        next.add(invoiceId)
      }
      return next
    })
  }

  const toggleVisibleInvoices = () => {
    setSelectedInvoiceIds((current) => {
      const next = new Set(current)
      if (filteredInvoices.length > 0 && filteredInvoices.every((invoice) => next.has(invoice.id))) {
        filteredInvoices.forEach((invoice) => next.delete(invoice.id))
      } else {
        filteredInvoices.forEach((invoice) => next.add(invoice.id))
      }
      return next
    })
  }

  const selectAllMatching = () => {
    setSelectedInvoiceIds(new Set(filteredInvoices.map((invoice) => invoice.id)))
  }

  const handlePrintSelected = () => {
    if (selectedInvoices.length === 0) {
      setErrorMessage(t('invoices.selectAtLeastOne'))
      return
    }

    if (!confirmLegacyPresentation(selectedInvoices)) return

    setPrintingInvoice(null)
    setCombinedPrintInvoices(selectedInvoices)
    setPrintTemplateDialogOpen(true)
  }

  const cancelPrintSetup = () => {
    setPrintTemplateDialogOpen(false)
    setPrintingInvoice(null)
    setCombinedPrintInvoices([])
  }

  const printTemplateDialog = printTemplateDialogOpen ? (
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/40 px-4 py-[max(1rem,env(safe-area-inset-top))] sm:py-12">
      <section ref={printDialogRef} role="dialog" aria-modal="true" aria-labelledby="invoice-print-template-title" className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
        <h2 id="invoice-print-template-title" className="text-lg font-semibold text-slate-950">{t('invoices.printTemplateTitle')}</h2>
        <p className="mt-2 text-sm text-slate-600">{t('invoices.printTemplateDescription')}</p>
        <label className="mt-4 block space-y-1">
          <span className="text-sm font-medium">{t('invoices.printTemplateLabel')}</span>
          <AppSelect ariaLabel={t('invoices.printTemplateLabel')} value={printTemplate} onChange={(value) => setPrintTemplate(value as InvoicePrintTemplate)} options={[
            { value: 'business', label: t('invoices.printTemplateBusiness') },
            { value: 'minimal', label: t('invoices.printTemplateMinimal') },
          ]} />
        </label>
        <div className="mt-5 flex flex-col-reverse justify-end gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={cancelPrintSetup}>{t('common.cancel')}</Button>
          <Button type="button" variant="outline" disabled={exporting} onClick={() => {
            setPrintTemplateDialogOpen(false)
            void exportFiles(printingInvoice ? [printingInvoice] : combinedPrintInvoices, 'print')
          }}><Printer className="h-4 w-4" />PDF 1:1</Button>
          <Button type="button" onClick={runPrint}><Printer className="h-4 w-4" />{t('invoices.print')}</Button>
        </div>
      </section>
    </div>
  ) : null

  if (companyLoading || loading) {
    return (
      <PageContainer>
        <PageHeader title={t('invoices.title')} description={t('invoices.description')} />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!currentCompany) {
    return (
      <PageContainer>
        <PageHeader title={t('invoices.title')} description={t('invoices.description')} />
        <EmptyState
          icon={Building2}
          title={t('common.noWorkspaceSelected')}
          description={t('dashboard.noWorkspace')}
          action={{ label: t('common.goToOnboarding'), onClick: () => router.push('/onboarding') }}
        />
      </PageContainer>
    )
  }

  if (currentCompany.type !== 'business') {
    return (
      <PageContainer>
        <PageHeader title={t('invoices.title')} description={t('invoices.description')} />
        <EmptyState
          icon={Building2}
          title={t('common.businessOnlyTitle')}
          description={t('common.businessOnlyDescription')}
          action={{ label: t('nav.workspaces'), onClick: () => router.push('/app/workspaces') }}
        />
      </PageContainer>
    )
  }
  const previewBuyer = formData.client_id ? parties.buyer : quickClient.name.trim()
    ? { ...invoiceParties(null, null).buyer, name: quickClient.name.trim(), phone: quickClient.phone.trim() }
    : null
  const canChooseIssue = !isFinalizedInvoice && !revising
    && (formData.status === 'draft' || formData.status === 'sent')
  const preview = showForm && formData.issue_date ? (
    <StandardInvoiceRenderer
      model={isFinalizedInvoice && editingInvoice
        ? buildInvoiceDocument(editingInvoice, true)
        : editorModel(canChooseIssue ? { ...formData, status: 'draft' } : formData, calculated, previewBuyer)}
      intlLocale={intlLocale} t={t} currencySymbolPosition={currencySymbolPosition} printTemplate={printTemplate} />
  ) : <p>{t('invoices.validation.issueDateRequired')}</p>
  const saveDisabled = saving || refreshing || !companyLegalLoaded || !companyBrandingLoaded

  return (
    <PageContainer>
      {printTemplateDialog}
      {printingInvoice && (
        <div className="print-area print-invoice hidden" data-invoice-print-root>
          <StandardInvoiceRenderer model={buildInvoiceDocument(printingInvoice, true)} issuerProfile={issuerProfile?.userId === userId ? issuerProfile : undefined} intlLocale={intlLocale} t={t} currencySymbolPosition={currencySymbolPosition} printTemplate={printTemplate} />
          <div className="invoice-print-page-number" aria-hidden="true">{t('kassenbuch.page')} </div>
        </div>
      )}
      {combinedPrintInvoices.length > 0 && (
        <div className="print-area print-invoice print-invoice-batch hidden" data-invoice-print-root>
          {combinedPrintInvoices.map((invoice) => <StandardInvoiceRenderer key={invoice.id} model={buildInvoiceDocument(invoice, false)} issuerProfile={issuerProfile?.userId === userId ? issuerProfile : undefined} intlLocale={intlLocale} t={t} currencySymbolPosition={currencySymbolPosition} printTemplate={printTemplate} />)}
          <div className="invoice-print-page-number" aria-hidden="true">{t('kassenbuch.page')} </div>
        </div>
      )}
      <div hidden={showForm}>
      <PageHeader title={t('invoices.title')} description={`${t('invoices.description')} · ${currentCompany.name}`} className={crmHeader}>
        <Button disabled={refreshing} onClick={() => openCreateForm(filteredClient?.id ?? '')}>
          <FileText className="h-4 w-4" />
          {t('invoices.add')}
        </Button>
      </PageHeader>

      <details className="mb-2 w-fit max-w-full">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md border bg-white px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">
          <Bookmark className="size-4" />{savedTableViewsI18n[locale].title}
        </summary>
        <SavedTableViews
          compact
          kind="invoices"
          userId={userId}
          workspaceId={currentCompany.id}
          state={{ statusFilter }}
          applyDefault={!searchParams.toString()}
          onApply={applySavedInvoiceView}
        />
      </details>

      {filteredClient && (
        <div className="mb-5 hidden items-center justify-between gap-4 border-y border-slate-200 bg-slate-50 px-3 py-3 lg:flex">
          <p className="min-w-0 text-sm text-slate-700">
            <span className="font-medium">{t('invoices.client')}:</span>{' '}
            <span className="break-words">{filteredClient.client_company || filteredClient.name}</span>
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => router.push('/app/invoices')}>{t('common.clear')}</Button>
        </div>
      )}

      {message && <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-4 text-green-800">{message}</div>}
      {errorMessage && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">{errorMessage}</div>}

      {invoiceLocalDrafts.length > 0 && (
        <details className="mb-3 space-y-2 text-sm">
          <summary className="cursor-pointer py-2 font-semibold">{t('offline.invoice.draftsTitle')} ({invoiceLocalDrafts.length})</summary>
          <div>
            <p className="text-sm text-slate-600">{t('offline.invoice.draftsDescription')}</p>
          </div>
          {invoiceLocalDrafts.map((draft) => {
            const label = draft.payload.clientName || draft.payload.quickClient.name || t('invoices.noClient')
            return (
              <Card key={draft.localId}>
                <CardContent className="flex flex-col gap-2 p-2 sm:p-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-slate-900">{label}</p>
                    <p className="mt-1 break-all text-xs text-slate-500">{t('offline.invoice.localId')}: {draft.localId}</p>
                    <p className="mt-1 text-xs text-slate-500">{new Date(draft.updatedAt).toLocaleString(locale)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={() => reviewLocalInvoiceDraft(draft)}>{t('offline.invoice.review')}</Button>
                    <Button type="button" variant="outline" onClick={() => void discardLocalInvoiceDraft(draft)}>{t('offline.invoice.discard')}</Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </details>
      )}

      </div>
      {showForm && (
        <div className="min-w-0 pb-16">
            {isFinalizedInvoice && (
              <p className="mb-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" role="status">
                {t(isExistingPaidInvoice ? 'invoices.paidInvoiceReadOnly' : 'invoices.issuedContentReadOnly')}
              </p>
            )}
            {invoiceLocalDraftId && (!isOnline || reviewingLocalDraft) && (
              <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
                {invoiceLocalDrafts.some((draft) => draft.localId === invoiceLocalDraftId)
                  ? t('offline.invoice.savedLocally')
                  : t('offline.invoice.savingLocally')}
              </p>
            )}
            {isExistingPaidInvoice && editingInvoice && editingInvoice.company_id === currentCompany?.id && (
              <InvoiceCashPayments workspaceId={editingInvoice.company_id} invoiceId={editingInvoice.id}
                number={editingInvoice.invoice_number} locale={locale} />
            )}
          <form onSubmit={handleSubmit} inert={refreshing} aria-busy={saving}
            className="min-w-0 text-sm [&_input]:min-w-0 [&_label]:min-w-0 [&_input]:scroll-mt-52 [&_textarea]:scroll-mt-52">
            <header className="lg:sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 mb-4 flex flex-wrap items-center justify-between gap-2 border-b bg-white py-2 xl:top-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 tabIndex={-1} ref={editorHeading} className="scroll-mt-24 text-lg font-semibold outline-none">
                  {editingInvoice ? t('invoices.edit') : t('invoices.add')}
                </h1>
                {!isFinalizedInvoice && !revising && <span className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-800">{t('invoices.status.draft')}</span>}
              </div>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center [&>button]:h-auto [&>button]:min-h-9 [&>button]:whitespace-normal">
                <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void closeInvoiceForm()}>{t('common.cancel')}</Button>
                <EditorPreview draft={!isFinalizedInvoice}>{preview}</EditorPreview>
                {isOnline && (canChooseIssue ? <>
                  <Button type="submit" size="sm" variant="outline" value="draft" disabled={saveDisabled}>{draftLabel}</Button>
                  <Button type="submit" size="sm" value="sent" disabled={saveDisabled}>{saving ? t('common.loading') : issueLabel}</Button>
                </> : <Button type="submit" size="sm" disabled={saveDisabled}>{saving ? t('common.loading') : reviewingLocalDraft ? t('offline.invoice.saveToLeonety') : t('common.saveChanges')}</Button>)}
              </div>
            </header>
            {errorMessage && <p role="alert" ref={editorError} tabIndex={-1} className="mb-3 scroll-mt-52 text-rose-800">{errorMessage}</p>}
            {message && <p role="status" className="mb-3 text-green-800">{message}</p>}
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(360px,1fr)]">
            <div className="min-w-0 space-y-4">
              <div className="grid items-end gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.client')}</span>
                  <AppSelect
                    value={formData.client_id}
                    disabled={Boolean(sourceContractClientId) || isFinalizedInvoice || !companyLegalLoaded}
                    onChange={(value) => {
                      if (value === formData.client_id) return
                      const original = invoiceParties(null, clients.find(c => c.id === formData.client_id)).buyer
                      const changed = formData.client_id
                        ? JSON.stringify(parties.buyer) !== JSON.stringify(original)
                        : Boolean(quickClient.name || quickClient.phone || quickClient.interested_in)
                      if (changed && !window.confirm(discardLabel)) return
                      setOverrides({ sender: parties.sender, buyer: invoiceParties(null, clients.find(c => c.id === value)).buyer })
                      setFormData({ ...formData, client_id: value })
                      if (value) setQuickClient({ name: '', phone: '', interested_in: '' })
                    }}
                    options={[
                      { value: '', label: t('invoices.noClient') },
                      ...clients.map((client) => ({ value: client.id, label: client.name })),
                    ]}
                  />
                  {sourceContractClientId && <span className="text-xs text-slate-500">{t('invoices.contractClientLocked')}</span>}
                </label>
                {!formData.client_id && !isFinalizedInvoice && (
                  <details open={Boolean(quickClient.name || quickClient.phone || quickClient.interested_in)}
                    className="min-w-0 sm:open:col-span-2">
                    <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-medium text-blue-700">
                      <PackagePlus className="size-4 shrink-0" />{t('invoices.quickClient')}
                    </summary>
                    <div className="mt-2 grid gap-2 md:grid-cols-3">
                      <input
                        value={quickClient.name}
                        disabled={isFinalizedInvoice}
                        onChange={(event) => setQuickClient({ ...quickClient, name: event.target.value })}
                        className="rounded-md border bg-white px-3 py-2 text-sm"
                        aria-label={t('clients.name')} placeholder={t('clients.name')}
                      />
                      <input
                        value={quickClient.phone}
                        type="tel" inputMode="tel"
                        disabled={isFinalizedInvoice}
                        onChange={(event) => setQuickClient({ ...quickClient, phone: event.target.value })}
                        className="rounded-md border bg-white px-3 py-2 text-sm"
                        aria-label={t('clients.phone')} placeholder={t('clients.phone')}
                      />
                      <input
                        value={quickClient.interested_in}
                        disabled={isFinalizedInvoice}
                        onChange={(event) => setQuickClient({ ...quickClient, interested_in: event.target.value })}
                        className="rounded-md border bg-white px-3 py-2 text-sm"
                        aria-label={t('clients.interestedIn')} placeholder={t('clients.interestedIn')}
                      />
                    </div>
                  </details>
                )}
              </div>
              {!isFinalizedInvoice && <InvoiceParties value={parties} change={setOverrides} paymentTerms={formData.payment_terms}
                disabled={saving || refreshing || !companyLegalLoaded} offline={!isOnline} refresh={refreshParties} />}
              <section className="space-y-2 border-t pt-3">
                <h2 className="font-semibold">{t('invoices.documentTitle')}</h2>
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.invoiceNumber')}</span>
                  {!isOnline && invoiceLocalDraftId
                    ? <span className="block rounded-md border border-dashed px-3 py-2 text-sm text-slate-500">{t('offline.invoice.offlineNumber')}</span>
                    : <input value={formData.invoice_number} disabled={isFinalizedInvoice} onChange={(event) => setFormData({ ...formData, invoice_number: event.target.value })} className="w-full rounded-md border px-3 py-2 disabled:bg-slate-50 disabled:text-slate-600" required />}
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.status')}</span>
                  {!isOnline || reviewingLocalDraft
                    ? <span className="block rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-600">{invoiceLocalDraftId ? t('offline.localDraft') : formatInvoiceStatus(formData.status, t)}</span>
                    : <AppSelect
                      value={formData.status}
                      onChange={(value) => setFormData({ ...formData, status: value as InvoiceStatus })}
                      options={(isFinalizedInvoice || revising ? visibleInvoiceStatuses : ['draft' as const, ...visibleInvoiceStatuses]).map((status) => ({ value: status, label: formatInvoiceStatus(status, t) }))}
                    />}
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.issueDate')}</span>
                  <input type="date" value={formData.issue_date} disabled={isFinalizedInvoice} onChange={(event) => setFormData({ ...formData, issue_date: event.target.value })} className="w-full rounded-md border px-3 py-2 disabled:bg-slate-50 disabled:text-slate-600" required />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.dueDate')}</span>
                  <input type="date" value={formData.due_date} disabled={isFinalizedInvoice} onChange={(event) => setFormData({ ...formData, due_date: event.target.value })} className="w-full rounded-md border px-3 py-2 disabled:bg-slate-50 disabled:text-slate-600" />
                </label>

                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('common.currency')}</span>
                  <AppSelect
                    value={formData.currency}
                    disabled={isFinalizedInvoice}
                    onChange={(value) => setFormData({ ...formData, currency: normalizeCurrencyCode(value) })}
                    options={currencyOptions.map((option) => ({ value: option.code, label: `${option.code} - ${option.label}` }))}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('invoices.taxCountry')}</span>
                  <AppSelect
                    value={formData.tax_country}
                    disabled={isFinalizedInvoice}
                    onChange={(value) => {
                      const nextCountry = value as TaxCountryCode
                      const nextRate = getTaxRate(nextCountry, 'standard')
                      setFormData({
                        ...formData,
                        tax_country: nextCountry,
                        items: formData.items.map((item) => ({
                          ...item,
                          tax_rate: item.tax_rate === 0 ? 0 : nextRate,
                        })),
                      })
                    }}
                    options={taxCountries.map((country) => ({ value: country.code, label: country.label }))}
                  />
                </label>
              </div>
              </section>

              <fieldset disabled={isFinalizedInvoice} className="min-w-0 space-y-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{t('invoices.items')}</h3>
                  <Button type="button" variant="outline" size="sm" onClick={() => setFormData({ ...formData, items: [...formData.items, newItem(getTaxRate(formData.tax_country, 'standard'))] })}>{t('invoices.addItem')}</Button>
                </div>
                {formData.items.map((item, index) => {
                  const normalizedLine = isFinalizedInvoice ? item : calculateItems([item]).items[0]
                  return (
                    <div key={index} className="grid min-w-0 grid-cols-1 items-end gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[minmax(125px,1.2fr)_1fr_1fr_1fr]">
                      <label className="col-span-full grid gap-1">
                        <span className="text-xs font-medium text-slate-600">{t('invoices.product')}</span>
                        {products.length > 0 && (
                          <AppSelect
                            value=""
                            onChange={(value) => applyProductToItem(index, value)}
                            options={[
                              { value: '', label: t('invoices.selectProduct'), disabled: true },
                              ...products.map((product) => ({
                                value: product.id,
                                label: `${product.name}${product.sku ? ` · ${product.sku}` : ''}`,
                              })),
                            ]}
                            ariaLabel={t('invoices.selectProduct')}
                          />
                        )}
                        <input value={item.description} onChange={(event) => updateItem(index, { description: event.target.value })} className="w-full rounded-md border px-3 py-2 text-sm" placeholder={t('common.description')} required />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">{t('invoices.quantity')}</span>
                        <div className="flex overflow-hidden rounded-md border">
                          <button
                            type="button"
                            className="px-3 text-sm font-semibold hover:bg-slate-50"
                            onClick={() => updateItem(index, { quantity: Number((item.quantity + 1).toFixed(2)) })}
                            aria-label={t('invoices.increaseQuantity')}
                          >
                            +
                          </button>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.quantity}
                            onChange={(event) => updateItem(index, { quantity: Number(event.target.value) })}
                            className="w-full border-x px-2 py-2 text-center text-sm"
                          />
                          <button
                            type="button"
                            className="px-3 text-sm font-semibold hover:bg-slate-50"
                            onClick={() => updateItem(index, { quantity: Math.max(0, Number((item.quantity - 1).toFixed(2))) })}
                            aria-label={t('invoices.decreaseQuantity')}
                          >
                            -
                          </button>
                        </div>
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">{t('invoiceSettings.unit')}</span>
                        <input value={item.unit ?? ''} onChange={(event) => updateItem(index, { unit: event.target.value })} className="w-full min-w-0 rounded-md border px-3 py-2 text-sm" maxLength={40} />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">{t('invoices.price')}</span>
                        <input type="number" min="0" step="0.01" value={item.unit_price} onChange={(event) => updateItem(index, { unit_price: Number(event.target.value) })} className="w-full rounded-md border px-3 py-2 text-sm" placeholder={t('invoices.price')} />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">{t('invoices.vat')}</span>
                        <AppSelect
                          value={String(item.tax_rate)}
                          onChange={(value) => updateItem(index, { tax_rate: Number(value) })}
                          options={vatOptions}
                          ariaLabel={t('invoices.vat')}
                        />
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-xs font-medium text-slate-600">{t('invoices.lineTotal')}</span>
                        <div className="break-words rounded-md bg-slate-50 px-2 py-2 text-right text-sm font-medium">{formatCurrency(normalizedLine.line_total, formData.currency)}</div>
                      </label>
                      <div className="flex items-end justify-end sm:col-span-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => removeItem(index)}>{t('invoices.remove')}</Button>
                      </div>
                    </div>
                  )
                })}
              </div>
              </fieldset>
              <h2 className="border-t pt-3 font-semibold">{t('invoices.tax')} · {t('invoices.payment')}</h2>
              {formData.status === 'paid' && !reviewingLocalDraft && isOnline && (
                <div className="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-sm font-medium">{t('invoices.paymentMethod')}</span>
                      <AppSelect
                        value={formData.payment_method}
                        disabled={isExistingPaidInvoice}
                        onChange={(value) => setFormData({ ...formData, payment_method: value as PaymentMethod })}
                        options={[
                          { value: 'bank_transfer', label: t('invoices.paymentBankTransfer') },
                          { value: 'card', label: t('invoices.paymentCard') },
                          { value: 'cash', label: t('invoices.paymentCash') },
                        ]}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-sm font-medium">{t('invoices.amountPaid')}</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={formData.amount_paid}
                        disabled={isExistingPaidInvoice}
                        onChange={(event) => setFormData({ ...formData, amount_paid: event.target.value })}
                        className="w-full rounded-md border bg-white px-3 py-2"
                        placeholder={String(invoiceTotalForPayment)}
                      />
                      {formData.payment_method === 'bank_transfer' && parties.sender.iban && (
                        <p className="text-xs text-slate-500">IBAN: {parties.sender.iban}</p>
                      )}
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={formData.split_payment}
                      disabled={isExistingPaidInvoice}
                      onChange={(event) => setFormData({
                        ...formData,
                        split_payment: event.target.checked,
                        payments: formData.payments.length > 0 ? formData.payments : [newPaymentAllocation('cash'), newPaymentAllocation('card'), newPaymentAllocation('bank_transfer')],
                      })}
                      className="h-4 w-4"
                    />
                    {t('invoices.splitPayment')}
                  </label>
                  {formData.split_payment && (
                    <div className="space-y-2">
                      {formData.payments.map((payment, index) => (
                        <div key={index} className="grid gap-2 rounded-md border border-slate-200 bg-white p-2 md:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto]">
                          <AppSelect
                            value={payment.method}
                            disabled={isExistingPaidInvoice}
                            onChange={(value) => setFormData({
                              ...formData,
                              payments: formData.payments.map((item, itemIndex) => itemIndex === index ? { ...item, method: value as PaymentMethod } : item),
                            })}
                            options={[
                              { value: 'cash', label: t('invoices.paymentCash') },
                              { value: 'card', label: t('invoices.paymentCard') },
                              { value: 'bank_transfer', label: t('invoices.paymentBankTransfer') },
                            ]}
                            ariaLabel={t('invoices.paymentMethod')}
                          />
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={payment.amount}
                            disabled={isExistingPaidInvoice}
                            onChange={(event) => setFormData({
                              ...formData,
                              payments: formData.payments.map((item, itemIndex) => itemIndex === index ? { ...item, amount: Number(event.target.value) } : item),
                            })}
                            className="w-full rounded-md border px-3 py-2 text-sm"
                            aria-label={t('invoices.paymentAmount')}
                          />
                          <input
                            value={payment.reference ?? ''}
                            disabled={isExistingPaidInvoice}
                            onChange={(event) => setFormData({
                              ...formData,
                              payments: formData.payments.map((item, itemIndex) => itemIndex === index ? { ...item, reference: event.target.value } : item),
                            })}
                            className="w-full rounded-md border px-3 py-2 text-sm"
                            placeholder={t('invoices.paymentReference')}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isExistingPaidInvoice}
                            onClick={() => setFormData({ ...formData, payments: formData.payments.filter((_, itemIndex) => itemIndex !== index) })}
                          >
                            {t('common.delete')}
                          </Button>
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={isExistingPaidInvoice} onClick={() => setFormData({ ...formData, payments: [...formData.payments, newPaymentAllocation('cash')] })}>
                          {t('invoices.addPaymentPart')}
                        </Button>
                        <p className="text-sm text-slate-600">
                          {t('invoices.splitTotal')}: {formatCurrency(formData.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0), formData.currency, intlLocale)}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <fieldset disabled={isFinalizedInvoice} className="grid min-w-0 gap-3">
                <label className="min-w-0 space-y-1">
                  <span className="text-sm font-medium">{t('invoiceSettings.paymentTerms')}</span>
                  <textarea value={formData.payment_terms} disabled={isFinalizedInvoice} onChange={(event) => {
                    termsEdited.current = true
                    setFormData({ ...formData, payment_terms: event.target.value })
                  }} className="min-h-20 w-full rounded-md border px-3 py-2 disabled:bg-slate-50 disabled:text-slate-600" />
                </label>
              <label className="block space-y-1">
                <span className="text-sm font-medium">{t('invoices.clientDetailsForPrint')}</span>
                <textarea
                  value={formData.notes}
                  onChange={(event) => setFormData({ ...formData, notes: event.target.value })}
                  className="min-h-20 w-full rounded-md border px-3 py-2"
                  placeholder={t('invoices.clientDetailsPlaceholder')}
                />
              </label>

              {(!parties.sender.iban || !parties.sender.bic || !parties.sender.account_holder || !parties.sender.bank_name || !parties.sender.tax_number) && (
                <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t('invoiceSettings.missingPaymentDetails')}</p>
              )}
              <details className="min-w-0 rounded-md border border-slate-200 px-3" open={!supportsClientDetails}>
                <summary className="cursor-pointer py-3 text-sm font-medium text-slate-700">{t('invoices.printVisibility')}</summary>
                <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                  {([
                    [includeSellerDetails, handleIncludeSellerDetailsChange, 'invoices.includeSellerDetails'],
                    [includeIssuerDetails, handleIncludeIssuerChange, 'invoices.includeIssuerDetails'],
                  ] as Array<[boolean, (checked: boolean) => void, string]>).map(([checked, onChange, labelKey]) => (
                    <label key={labelKey} className="flex min-h-11 items-center gap-3 rounded-sm py-2 text-sm text-slate-700">
                      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-5 w-5 shrink-0 accent-blue-700" />
                      <span>{t(labelKey)}</span>
                    </label>
                  ))}
                </div>

                <div className="mt-2 border-t border-slate-100 pt-2">
                  <p className="text-xs font-medium text-slate-600">{t('invoices.sellerTaxIdentifiers')}</p>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                    {([
                      ['taxNumber', 'invoices.includeSellerTaxNumber'],
                      ['vatId', 'invoices.includeSellerVatId'],
                    ] as Array<[keyof SellerPrintFields, string]>).map(([field, labelKey]) => (
                      <label key={field} className="flex min-h-11 items-center gap-3 rounded-sm py-2 text-sm text-slate-700">
                        <input type="checkbox" checked={sellerPrintFields[field]} onChange={(event) => handleSellerPrintFieldChange(field, event.target.checked)} className="h-5 w-5 shrink-0 accent-blue-700" />
                        <span>{t(labelKey)}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="mt-2 border-t border-slate-100 pt-2">
                  <label className="flex min-h-11 items-center gap-3 rounded-sm py-2 text-sm text-slate-700">
                    <input type="checkbox" checked={includeClientDetails} onChange={(event) => handleIncludeClientDetailsChange(event.target.checked)} className="h-5 w-5 shrink-0 accent-blue-700" />
                    <span>{t('invoices.includeClientDetails')}</span>
                  </label>
                  {!supportsClientDetails && <p className="mb-2 text-xs text-amber-700">{t('clients.detailsMigrationRequired')}</p>}
                  <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                    {([
                      ['company', 'invoices.includeClientCompany'],
                      ['email', 'invoices.includeClientEmail'],
                      ['phone', 'invoices.includeClientPhone'],
                      ['taxNumber', 'invoices.includeClientTaxNumber'],
                      ['vatId', 'invoices.includeClientVatId'],
                    ] as Array<[keyof InvoiceClientPrintFields, string]>).map(([field, labelKey]) => (
                      <label key={field} className="flex min-h-11 items-center gap-3 rounded-sm py-2 text-sm text-slate-700">
                        <input type="checkbox" checked={clientPrintFields[field]} disabled={!includeClientDetails} onChange={(event) => handleClientPrintFieldChange(field, event.target.checked)} className="h-5 w-5 shrink-0 accent-blue-700 disabled:opacity-50" />
                        <span>{t(labelKey)}</span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{t('invoices.clientNameAddressAlwaysIncluded')}</p>
                </div>
              </details>
              </fieldset>
            </div>
            <aside className="min-w-0 space-y-3 xl:sticky xl:top-20">
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-4 tabular-nums">
                <div className="flex justify-between"><span>{t('invoices.subtotal')}</span><span>{formatCurrency(invoiceSubtotalForDisplay, formData.currency)}</span></div>
                <div className="flex justify-between"><span>{t('invoices.tax')}</span><span>{formatCurrency(invoiceTaxForDisplay, formData.currency)}</span></div>
                <div className="flex justify-between border-t pt-2 font-semibold"><span>{t('invoices.total')}</span><span>{formatCurrency(invoiceTotalForPayment, formData.currency)}</span></div>
              </div>
              <div className="hidden xl:block">
                <h2 className="mb-2 font-medium">{previewLabel} · {isFinalizedInvoice ? t('invoices.documentTitle') : t('invoices.status.draft')}</h2>
                <div tabIndex={0} role="region" aria-label={previewLabel} className="max-h-[calc(100dvh-280px)] overflow-auto rounded-md border border-slate-200 focus-visible:ring-2 focus-visible:ring-blue-600">
                  <PreviewSheet>{preview}</PreviewSheet>
                </div>
              </div>
            </aside>
            </div>
          </form>
        </div>
      )}

      {!showForm && (invoices.length === 0 ? (
        <EmptyState
          title={filteredClient ? t('clients.crm.noInvoices') : t('invoices.noInvoices')}
          description={filteredClient ? t('clients.crm.noInvoicesDescription') : t('invoices.noInvoicesDescription')}
          action={filteredClient ? { label: t('clients.crm.createInvoice'), onClick: () => openCreateForm(filteredClient.id) } : undefined}
        />
      ) : (
        <div className="space-y-2">
          <div className="grid items-center gap-2 lg:grid-cols-[auto_12rem_1fr]">
            <FinanceSearchInput label={t('invoices.invoiceNumber')} placeholder={t('invoices.invoiceNumber')} value={invoiceSearch}
              onChange={value => { setInvoiceSearch(value); setSelectedInvoiceIds(new Set()) }} />
            <CrmFilters>
              <label className="space-y-1">
                <span className="sr-only">{t('invoices.filterStatus')}</span>
                <AppSelect
                  value={statusFilter}
                  onChange={(value) => {
                    setStatusFilter(value as InvoiceStatusFilter)
                    setSelectedInvoiceIds(new Set())
                  }}
                  options={[
                    { value: 'all', label: t('invoices.filterAll') },
                    { value: 'paid', label: formatInvoiceStatus('paid', t) },
                    { value: 'unpaid', label: t('invoices.filterUnpaid') },
                    { value: 'overdue', label: formatInvoiceStatus('overdue', t) },
                    { value: 'cancelled', label: formatInvoiceStatus('cancelled', t) },
                  ]}
                />
              </label>
            </CrmFilters>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white">
                    <input type="checkbox" checked={allVisibleInvoicesSelected} onChange={toggleVisibleInvoices} aria-label={t('invoices.selectVisible')} className="h-5 w-5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2" />
                  </span>
                  {t('invoices.selectVisible')}
                </label>
                <Button type="button" variant="outline" size="sm" onClick={selectAllMatching} disabled={filteredInvoices.length === 0}>
                  {t('invoices.selectAllMatching')}
                </Button>
                {selectedInvoices.length > 0 && (
                  <div className="flex w-full flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 p-2 sm:w-auto sm:ml-auto">
                    <span className="text-sm font-medium text-blue-900">{t('invoices.selectedCount').replace('{count}', String(selectedInvoices.length))}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => setSelectedInvoiceIds(new Set())}>
                      {t('common.clear')}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={handlePrintSelected}>
                      <Printer className="h-4 w-4" />
                      {t('invoices.printSelected')}
                    </Button>
                    {downloadButtons(selectedInvoices)}
                  </div>
                )}
              </div>
          </div>
          {filteredInvoices.length === 0 ? (
            <EmptyState title={t('invoices.noInvoices')} description={t('invoices.noInvoicesDescription')} />
          ) : (
            <table className="block w-full text-left text-sm xl:table xl:rounded-md xl:border xl:bg-white">
              <thead className="sr-only bg-slate-50 text-xs text-slate-600 xl:not-sr-only">
                <tr className="[&_th]:px-2 [&_th]:py-3 [&_th]:font-medium">
                  <th scope="col">{t('invoices.invoiceNumber')}</th>
                  <th scope="col">{t('invoices.client')}</th>
                  <th scope="col">{t('invoices.issueDate')}</th>
                  <th scope="col">{t('invoices.dueDate')}</th>
                  <th scope="col">{t('invoices.status')}</th>
                  <th scope="col" className="text-right">{t('common.amount')}</th>
                  <th scope="col">{t('clients.crm.actions')}</th>
                  <th scope="col"><span className="sr-only">{t('invoices.selectInvoice')}</span></th>
                </tr>
              </thead>
              <tbody className="grid min-w-0 gap-2 xl:table-row-group">
                {filteredInvoices.map(invoice => (
                  <tr key={invoice.id} aria-label={invoice.invoice_number}
                    className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border p-3 [overflow-wrap:anywhere] xl:table-row xl:border-x-0 xl:[&_td]:px-2 xl:[&_td]:py-2 ${selectedInvoiceIds.has(invoice.id) ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'}`}>
                    <td className="font-semibold">{invoice.invoice_number}</td>
                    <td className="col-span-2 text-slate-700 xl:w-1/4">{invoice.document_snapshot?.buyer.name ?? (invoice.status === 'draft' && invoice.buyer_snapshot?.draftBuyer
                        ? invoiceParties(null, invoice.buyer_snapshot.draftBuyer).buyer.name
                        : invoice.clients?.name) ?? t('invoices.noClient')}</td>
                    <td className="text-slate-600 tabular-nums">
                      <span className="block text-xs xl:hidden">{t('invoices.issueDate')}</span>
                      <time dateTime={invoice.issue_date}>{displayDate(invoice.issue_date)}</time>
                    </td>
                    <td className="text-slate-600 tabular-nums">
                      <span className="block text-xs xl:hidden">{t('invoices.dueDate')}</span>
                      {invoice.due_date ? <time dateTime={invoice.due_date}>{displayDate(invoice.due_date)}</time> : '—'}
                    </td>
                    <td className="col-start-2 row-start-1 justify-self-end"><span className={crmBadge}>{formatInvoiceStatus(invoice.status, t)}</span></td>
                    <td className="col-span-2 whitespace-nowrap font-semibold tabular-nums xl:text-right">{formatCurrency(invoice.total, invoice.currency, intlLocale)}</td>
                    <td>
                      <div className="flex items-center gap-1">
                        <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={() => handleEdit(invoice)}>
                          {t('clients.crm.open')}
                        </Button>
                        <CrmActions name={invoice.invoice_number}>
                          {(!isInvoiceFinalized(invoice) || (cashInactive && invoice.manageable)) && (
                            <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={() => handleEdit(invoice)}>
                              <Edit className="h-4 w-4" />{t('common.edit')}
                            </Button>
                          )}
                          <Button type="button" variant="outline" size="sm" onClick={() => handlePrint(invoice)}>
                            <Printer className="h-4 w-4" />
                            {t('common.print')}
                          </Button>
                          {downloadButtons([invoice])}
                          {invoice.issued_at && invoice.document_snapshot?.schemaVersion === 5 && 'electronicInvoice' in invoice.document_snapshot && (
                            <Button type="button" variant="outline" size="sm" disabled={downloadingElectronicInvoiceId !== null} onClick={() => void downloadElectronicInvoice(invoice)}>
                              <Download className="h-4 w-4" />
                              {downloadingElectronicInvoiceId === invoice.id ? t('common.loading') : t('common.download')}
                            </Button>
                          )}
                          {(canDeleteInvoice(invoice) || (cashInactive && invoice.manageable)) && (
                            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteInvoice(invoice)}>
                              <Trash2 className="h-4 w-4" />
                              {t('common.delete')}
                            </Button>
                          )}
                        </CrmActions>
                      </div>
                    </td>
                    <td className="justify-self-end xl:w-12">
                      <label className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white">
                        <input
                          type="checkbox"
                          checked={selectedInvoiceIds.has(invoice.id)}
                          onChange={() => toggleInvoiceSelection(invoice.id)}
                          aria-label={`${t('invoices.selectInvoice')} ${invoice.invoice_number}`}
                          className="h-5 w-5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                        />
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      {deleteInvoice && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/40 px-4 pb-6 pt-[max(1.5rem,env(safe-area-inset-top))] sm:pt-20">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-950">{t('common.confirmDelete')}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {deleteInvoice.invoice_number} · {t(deleteInvoice.manageable ? 'invoices.confirmSavedDelete' : 'invoices.confirmDraftDelete')}
            </p>
            <div className="mt-5 flex flex-col justify-end gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={() => setDeleteInvoice(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="button" variant="destructive" disabled={deleting} onClick={() => void handleDelete(deleteInvoice)}>
                {t('common.delete')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageContainer>
  )
}
