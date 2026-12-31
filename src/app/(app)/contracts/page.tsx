'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Archive,
  ChevronDown,
  Copy,
  FileText,
  GripVertical,
  Loader2,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { CrmActions, crmBadge, crmHeader } from '@/components/crm/list'
import { getContractsCreateRedirect } from '@/lib/contract-client-routing'
import { FinanceSearchInput } from '@/components/finance/finance-list'
import { EmptyState, LoadingSkeleton, PageContainer, PageHeader } from '@/components'
import { AppSelect } from '@/components/app-select'
import { CountrySelector } from '@/components/country-selector'
import { formatCountryValue } from '@/lib/countries'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { createClient } from '@/lib/supabase-client'
import { useOfflineMode } from '@/contexts/offline-mode-context'
import { useLocalDraft } from '@/hooks/use-local-draft'
import {
  contractLanguages,
  contractPartyFields,
  contractStatuses,
  contractTemplates,
  createContractReference,
  createClientPartySnapshot,
  createCompanyPartySnapshot,
  createEmptyDocument,
  emptyContractTerms,
  emptyPartySnapshot,
  getContractTemplate,
  getLanguageName,
  isContractLanguage,
  isContractStatus,
  getContractPartyLines,
  normalizeContractPartySnapshot,
  refreshClientPartySnapshot,
  refreshCompanyPartySnapshot,
  type ContractClause,
  type ContractLanguage,
  type ContractPartySnapshot,
  type ContractStatus,
  type ContractTemplateId,
  type ContractTerms,
  type GeneratedContractDocument,
} from '@/lib/contracts'

interface ClientOption {
  id: string
  name: string
  email: string | null
  phone: string | null
  client_company: string | null
  street?: string | null
  house_number?: string | null
  postal_code?: string | null
  city?: string | null
  country?: string | null
  tax_number?: string | null
}

interface CompanyLegalDetails {
  legal_name: string | null
  legal_representative: string | null
  legal_street: string | null
  legal_house_number: string | null
  legal_postal_code: string | null
  legal_city: string | null
  legal_country_code: string | null
  legal_email: string | null
  legal_phone: string | null
  vat_id: string | null
  commercial_register: string | null
  register_court: string | null
  registration_number: string | null
  professional_regulatory_info: string | null
  additional_legal_text: string | null
}

interface ContractRow {
  id: string
  company_id: string
  client_id: string | null
  reference: string
  template_type: ContractTemplateId
  language: ContractLanguage
  title: string
  status: ContractStatus
  effective_date: string | null
  party_a_snapshot: ContractPartySnapshot
  party_b_snapshot: ContractPartySnapshot
  terms_snapshot: ContractTerms
  generated_document: GeneratedContractDocument
  created_by: string | null
  created_at: string
  updated_at: string
  finalized_at: string | null
}

type RewriteAction = 'professional' | 'shorter' | 'detailed' | 'simple' | 'provider' | 'client' | 'neutral'

interface ContractLocalDraft {
  clientId: string
  templateId: ContractTemplateId
  contractLanguage: ContractLanguage
  title: string
  status: 'draft'
  partyA: Partial<ContractPartySnapshot>
  partyB: Partial<ContractPartySnapshot>
  terms: ContractTerms
  document: GeneratedContractDocument
}

const rewriteActions: RewriteAction[] = ['professional', 'shorter', 'detailed', 'simple', 'provider', 'client', 'neutral']

function normalizeDocument(value: unknown, fallbackTitle: string): GeneratedContractDocument {
  const record = value && typeof value === 'object' ? value as Partial<GeneratedContractDocument> : {}
  return {
    title: String(record.title ?? fallbackTitle),
    introduction: String(record.introduction ?? ''),
    clauses: Array.isArray(record.clauses)
      ? record.clauses.map((clause, index) => ({
          id: String(clause?.id ?? `clause-${index + 1}`),
          heading: String(clause?.heading ?? ''),
          body: String(clause?.body ?? ''),
        }))
      : [],
    closing: String(record.closing ?? ''),
  }
}

function normalizeParty(value: unknown): ContractPartySnapshot {
  return normalizeContractPartySnapshot(value)
}

function normalizeTerms(value: unknown): ContractTerms {
  const record = value && typeof value === 'object' ? value as Partial<ContractTerms> : {}
  return {
    ...emptyContractTerms,
    ...record,
  }
}

function createClause() {
  return {
    id: `clause-${Date.now()}`,
    heading: '',
    body: '',
  }
}

function parseContractRow(row: Record<string, unknown>): ContractRow {
  const title = String(row.title ?? '')
  return {
    id: String(row.id),
    company_id: String(row.company_id),
    client_id: row.client_id ? String(row.client_id) : null,
    reference: String(row.reference ?? ''),
    template_type: contractTemplates.some((template) => template.id === row.template_type)
      ? row.template_type as ContractTemplateId
      : 'general_service',
    language: isContractLanguage(String(row.language)) ? String(row.language) as ContractLanguage : 'en',
    title,
    status: isContractStatus(String(row.status)) ? String(row.status) as ContractStatus : 'draft',
    effective_date: row.effective_date ? String(row.effective_date) : null,
    party_a_snapshot: normalizeParty(row.party_a_snapshot),
    party_b_snapshot: normalizeParty(row.party_b_snapshot),
    terms_snapshot: normalizeTerms(row.terms_snapshot),
    generated_document: normalizeDocument(row.generated_document, title),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    finalized_at: row.finalized_at ? String(row.finalized_at) : null,
  }
}

function ContractsWorkspace({ initialMode = 'saved' }: { initialMode?: 'saved' | 'create' }) {
  const { currentCompany, loading: companyLoading } = useCompany()
  const { isOnline } = useOfflineMode()
  const { locale, t } = useI18n()
  const searchParams = useSearchParams()
  const pageMode = searchParams.get('mode') === 'create' ? 'create' : initialMode
  const [supabase] = useState(() => createClient())
  const [contracts, setContracts] = useState<ContractRow[]>([])
  const [clients, setClients] = useState<ClientOption[]>([])
  const [clientsWorkspaceId, setClientsWorkspaceId] = useState<string | null>(null)
  const [companyLegal, setCompanyLegal] = useState<CompanyLegalDetails | null>(null)
  const [legalWorkspaceId, setLegalWorkspaceId] = useState<string | null>(null)
  const [legalLoadFailed, setLegalLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [rewritingClauseId, setRewritingClauseId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [languageFilter, setLanguageFilter] = useState('all')
  const [templateFilter, setTemplateFilter] = useState('all')
  const [clientFilter, setClientFilter] = useState('all')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editorVisible, setEditorVisible] = useState(pageMode === 'create')
  const [clientId, setClientId] = useState('')
  const [templateId, setTemplateId] = useState<ContractTemplateId>('general_service')
  const [contractLanguage, setContractLanguage] = useState<ContractLanguage>(isContractLanguage(locale) ? locale : 'en')
  const [title, setTitle] = useState('')
  const [reference, setReference] = useState(() => createContractReference())
  const [status, setStatus] = useState<ContractStatus>('draft')
  const [partyA, setPartyA] = useState<ContractPartySnapshot>(emptyPartySnapshot)
  const [partyB, setPartyB] = useState<ContractPartySnapshot>(emptyPartySnapshot)
  const [terms, setTerms] = useState<ContractTerms>(emptyContractTerms)
  const [document, setDocument] = useState<GeneratedContractDocument>(createEmptyDocument())
  const [viewingContract, setViewingContract] = useState<ContractRow | null>(null)
  const [refreshProposal, setRefreshProposal] = useState<{ partyA: ContractPartySnapshot; partyB: ContractPartySnapshot; linkedClientId?: string } | null>(null)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const restoredDraftKeyRef = useRef<string | null>(null)
  const editorWorkspaceRef = useRef<string | null>(null)
  const openedSearchContractRef = useRef<string | null>(null)
  const { draft: contractDraft, loading: contractDraftLoading, save: saveContractDraft, discard: discardContractDraft } = useLocalDraft<ContractLocalDraft>('contract', currentCompany?.id)

  const template = getContractTemplate(templateId)

  const loadData = useCallback(async () => {
    if (!currentCompany) {
      setClients([])
      setClientsWorkspaceId(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')

    const [contractResult, clientResult] = await Promise.all([
      supabase
        .from('contracts')
        .select('*')
        .eq('company_id', currentCompany.id)
        .neq('status', 'archived')
        .order('updated_at', { ascending: false }),
      supabase
        .from('clients')
        .select('id, name, email, phone, client_company, street, house_number, postal_code, city, country, tax_number')
        .eq('company_id', currentCompany.id)
        .order('name', { ascending: true }),
    ])

    if (contractResult.error) {
      setContracts([])
      setError(contractResult.error.code === '42P01' || contractResult.error.code === 'PGRST205'
        ? t('contracts.databaseRequired')
        : t('contracts.loadFailed'))
    } else {
      setContracts((contractResult.data ?? []).map((row) => parseContractRow(row as Record<string, unknown>)))
    }

    if (!clientResult.error) {
      setClients((clientResult.data ?? []) as ClientOption[])
      setClientsWorkspaceId(currentCompany.id)
    } else {
      setClients([])
      setClientsWorkspaceId(null)
    }

    setLoading(false)
  }, [currentCompany, supabase, t])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) void loadData()
    })
    return () => { cancelled = true }
  }, [loadData])

  useEffect(() => {
    const companyId = currentCompany?.id
    setCompanyLegal(null)
    setLegalWorkspaceId(null)
    setLegalLoadFailed(false)
    if (!companyId) return

    const controller = new AbortController()
    void fetch(`/api/workspaces/legal?companyId=${encodeURIComponent(companyId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({})) as { legal?: CompanyLegalDetails }
      if (!response.ok || !payload.legal) throw new Error('legal_load_failed')
      setCompanyLegal(payload.legal)
      setLegalWorkspaceId(companyId)
    }).catch((loadError) => {
      if (loadError instanceof Error && loadError.name === 'AbortError') return
      setLegalLoadFailed(true)
      setLegalWorkspaceId(companyId)
    })
    return () => controller.abort()
  }, [currentCompany?.id])

  useEffect(() => {
    if (pageMode === 'create') {
      setEditorVisible(true)
    }
  }, [pageMode])

  useEffect(() => {
    const nextWorkspaceId = currentCompany?.id ?? null
    if (editorWorkspaceRef.current === nextWorkspaceId) return
    editorWorkspaceRef.current = nextWorkspaceId
    restoredDraftKeyRef.current = null
    setEditingId(null)
    setClientId('')
    setTitle('')
    setStatus('draft')
    setPartyA(currentCompany ? { ...emptyPartySnapshot, name: currentCompany.name, company: currentCompany.name } : emptyPartySnapshot)
    setPartyB(emptyPartySnapshot)
    setTerms({ ...emptyContractTerms, currency: currentCompany?.currency ?? 'EUR' })
    setDocument(createEmptyDocument())
    setViewingContract(null)
    setRefreshProposal(null)
    setEditorVisible(pageMode === 'create')
  }, [currentCompany, pageMode])

  useEffect(() => {
    if (!currentCompany || legalWorkspaceId !== currentCompany.id || editingId || viewingContract || !editorVisible) return
    const profileParty = createCompanyPartySnapshot(companyLegal ?? {}, currentCompany.name)
    setPartyA((current) => {
      const next = { ...current }
      for (const [key, value] of Object.entries(profileParty)) {
        const field = key as keyof ContractPartySnapshot
        const isGenericWorkspaceName = (field === 'name' || field === 'company') && current[field] === currentCompany.name
        if (!current[field] || isGenericWorkspaceName) next[field] = value
      }
      return next
    })
  }, [companyLegal, currentCompany, editingId, editorVisible, legalWorkspaceId, viewingContract])

  useEffect(() => {
    if (pageMode !== 'create' || !contractDraft || contractDraft.workspaceId !== currentCompany?.id || restoredDraftKeyRef.current === contractDraft.key) return
    restoredDraftKeyRef.current = contractDraft.key
    const payload = contractDraft.payload
    setClientId(payload.clientId)
    setTemplateId(payload.templateId)
    setContractLanguage(payload.contractLanguage)
    setTitle(payload.title)
    setStatus('draft')
    setPartyA({ ...emptyPartySnapshot, ...payload.partyA, taxId: '' })
    setPartyB({ ...emptyPartySnapshot, ...payload.partyB, taxId: '' })
    setTerms({ ...emptyContractTerms, ...payload.terms })
    setDocument(normalizeDocument(payload.document, payload.title))
    setEditingId(null)
    setEditorVisible(true)
    setMessage(t('offline.draftRestored'))
  }, [contractDraft, currentCompany?.id, pageMode, t])

  useEffect(() => {
    if (contractDraftLoading || !editorVisible || editingId) return
    const hasMeaningfulInput = Boolean(
      title || clientId || partyB.name || partyB.company ||
      document.title || document.introduction || document.clauses.length || document.closing ||
      Object.entries(terms).some(([key, value]) => key !== 'currency' && Boolean(value))
    )
    if (!hasMeaningfulInput) return
    const timeout = window.setTimeout(() => {
      void saveContractDraft({
        clientId,
        templateId,
        contractLanguage,
        title,
        status: 'draft',
        partyA,
        partyB,
        terms,
        document,
      }).catch(() => undefined)
    }, 800)
    return () => window.clearTimeout(timeout)
  }, [clientId, contractDraftLoading, contractLanguage, document, editingId, editorVisible, partyA, partyB, saveContractDraft, templateId, terms, title])

  useEffect(() => {
    if (!currentCompany) return
    setPartyA((current) => ({
      ...current,
      name: current.name || currentCompany.name,
      company: current.company || currentCompany.name,
      country: current.country || '',
    }))
  }, [currentCompany])

  useEffect(() => {
    const preselectedClientId = searchParams.get('clientId')
    if (!preselectedClientId || clientsWorkspaceId !== currentCompany?.id || clients.length === 0) return
    const client = clients.find((item) => item.id === preselectedClientId)
    if (!client) return
    startCreate()
    setClientId(client.id)
    fillPartyBFromClient(client)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, clientsWorkspaceId, currentCompany?.id, searchParams])

  const filteredContracts = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase()
    return contracts.filter((contract) => {
      const client = clients.find((item) => item.id === contract.client_id)
      const haystack = [
        contract.title,
        contract.reference,
        client?.name,
        client?.client_company,
        contract.party_b_snapshot.name,
        contract.party_b_snapshot.company,
      ].filter(Boolean).join(' ').toLowerCase()

      return (!normalizedSearch || haystack.includes(normalizedSearch)) &&
        (statusFilter === 'all' || contract.status === statusFilter) &&
        (languageFilter === 'all' || contract.language === languageFilter) &&
        (templateFilter === 'all' || contract.template_type === templateFilter) &&
        (clientFilter === 'all' || contract.client_id === clientFilter)
    })
  }, [clientFilter, clients, contracts, languageFilter, search, statusFilter, templateFilter])

  function resetEditor() {
    setEditingId(null)
    setClientId('')
    setTemplateId('general_service')
    setContractLanguage(isContractLanguage(locale) ? locale : 'en')
    setTitle('')
    setReference(createContractReference())
    setStatus('draft')
    setPartyA(currentCompany ? { ...emptyPartySnapshot, name: currentCompany.name, company: currentCompany.name } : emptyPartySnapshot)
    setPartyB(emptyPartySnapshot)
    setTerms({ ...emptyContractTerms, currency: currentCompany?.currency ?? 'EUR' })
    setDocument(createEmptyDocument())
    setViewingContract(null)
    setRefreshProposal(null)
  }

  function startCreate() {
    resetEditor()
    setEditorVisible(true)
    setMessage('')
    setError('')
    window.requestAnimationFrame(() => editorRef.current?.focus())
  }

  function fillPartyBFromClient(client: ClientOption) {
    setPartyB(createClientPartySnapshot({
      name: client.name,
      company: client.client_company,
      street: client.street,
      houseNumber: client.house_number,
      postalCode: client.postal_code,
      city: client.city,
      country: client.country,
      email: client.email,
      phone: client.phone,
      taxNumber: client.tax_number,
    }))
  }

  function handleClientChange(nextClientId: string) {
    const client = clients.find((item) => item.id === nextClientId)
    if (client && editingId) {
      const proposal = createClientPartySnapshot({
        name: client.name,
        company: client.client_company,
        street: client.street,
        houseNumber: client.house_number,
        postalCode: client.postal_code,
        city: client.city,
        country: client.country,
        email: client.email,
        phone: client.phone,
        taxNumber: client.tax_number,
      })
      setRefreshProposal({ partyA, partyB: proposal, linkedClientId: nextClientId })
    } else if (editingId) {
      setRefreshProposal({ partyA, partyB: emptyPartySnapshot, linkedClientId: '' })
    } else if (client) {
      setClientId(nextClientId)
      fillPartyBFromClient(client)
    } else {
      setClientId(nextClientId)
    }
  }

  const editContract = useCallback((contract: ContractRow) => {
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    if (contract.status === 'finalized') {
      setViewingContract(contract)
      setEditorVisible(false)
      setRefreshProposal(null)
      return
    }
    setViewingContract(null)
    setRefreshProposal(null)
    setEditingId(contract.id)
    setEditorVisible(true)
    setClientId(contract.client_id ?? '')
    setTemplateId(contract.template_type)
    setContractLanguage(contract.language)
    setTitle(contract.title)
    setReference(contract.reference)
    setStatus(contract.status)
    setPartyA(contract.party_a_snapshot)
    setPartyB(contract.party_b_snapshot)
    setTerms(contract.terms_snapshot)
    setDocument(contract.generated_document)
    setMessage('')
    setError('')
    window.requestAnimationFrame(() => editorRef.current?.focus())
  }, [isOnline, t])

  useEffect(() => {
    const requestedContractId = searchParams.get('contractId')?.trim() ?? ''
    if (!requestedContractId) {
      openedSearchContractRef.current = null
      return
    }
    if (loading || !currentCompany) return

    const requestKey = `${currentCompany.id}:${requestedContractId}`
    if (openedSearchContractRef.current === requestKey) return
    const contract = contracts.find((item) => item.id === requestedContractId)
    if (!contract) return

    openedSearchContractRef.current = requestKey
    editContract(contract)
  }, [contracts, currentCompany, editContract, loading, searchParams])

  function duplicateContract(contract: ContractRow) {
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    setEditingId(null)
    setViewingContract(null)
    setRefreshProposal(null)
    setEditorVisible(true)
    setClientId(contract.client_id ?? '')
    setTemplateId(contract.template_type)
    setContractLanguage(contract.language)
    setTitle(`${contract.title} ${t('common.copy')}`)
    setReference(createContractReference())
    setStatus('draft')
    setPartyA(contract.party_a_snapshot)
    setPartyB(contract.party_b_snapshot)
    setTerms(contract.terms_snapshot)
    setDocument({
      ...contract.generated_document,
      title: `${contract.generated_document.title || contract.title} ${t('common.copy')}`,
    })
    setMessage(t('contracts.duplicateReady'))
    setError('')
    window.requestAnimationFrame(() => editorRef.current?.focus())
  }

  function createNewVersion(contract: ContractRow) {
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    setViewingContract(null)
    setRefreshProposal(null)
    setEditingId(null)
    setEditorVisible(true)
    setClientId(contract.client_id ?? '')
    setTemplateId(contract.template_type)
    setContractLanguage(contract.language)
    setTitle(`${contract.title} ${t('contracts.versionDraftSuffix')}`.trim())
    setReference(createContractReference())
    setStatus('draft')
    setPartyA(contract.party_a_snapshot)
    setPartyB(contract.party_b_snapshot)
    setTerms(contract.terms_snapshot)
    setDocument({ ...contract.generated_document, title: `${contract.generated_document.title || contract.title} ${t('contracts.versionDraftSuffix')}`.trim() })
    setMessage(t('contracts.versionDraftReady'))
    setError('')
    window.requestAnimationFrame(() => editorRef.current?.focus())
  }

  function proposePartyRefresh() {
    if (!companyLegal || !currentCompany) return
    const nextPartyA = refreshCompanyPartySnapshot(partyA, createCompanyPartySnapshot(companyLegal, currentCompany.name))
    const linkedClient = clients.find((item) => item.id === (refreshProposal?.linkedClientId ?? clientId))
    const nextPartyB = linkedClient
      ? refreshClientPartySnapshot(partyB, createClientPartySnapshot({
          name: linkedClient.name,
          company: linkedClient.client_company,
          street: linkedClient.street,
          houseNumber: linkedClient.house_number,
          postalCode: linkedClient.postal_code,
          city: linkedClient.city,
          country: linkedClient.country,
          email: linkedClient.email,
          phone: linkedClient.phone,
          taxNumber: linkedClient.tax_number,
        }))
      : partyB
    setRefreshProposal({ partyA: nextPartyA, partyB: nextPartyB })
  }

  function applyPartyRefresh() {
    if (!refreshProposal) return
    setPartyA(refreshProposal.partyA)
    setPartyB(refreshProposal.partyB)
    if (refreshProposal.linkedClientId !== undefined) setClientId(refreshProposal.linkedClientId)
    setRefreshProposal(null)
    setMessage(t('contracts.partyDetailsRefreshed'))
  }

  function updateClause(clauseId: string, patch: Partial<ContractClause>) {
    setDocument((current) => ({
      ...current,
      clauses: current.clauses.map((clause) => clause.id === clauseId ? { ...clause, ...patch } : clause),
    }))
  }

  function moveClause(clauseId: string, direction: -1 | 1) {
    setDocument((current) => {
      const index = current.clauses.findIndex((clause) => clause.id === clauseId)
      const nextIndex = index + direction
      if (index < 0 || nextIndex < 0 || nextIndex >= current.clauses.length) return current
      const clauses = [...current.clauses]
      const [removed] = clauses.splice(index, 1)
      clauses.splice(nextIndex, 0, removed)
      return { ...current, clauses }
    })
  }

  async function handleGenerate() {
    if (!currentCompany || generating) return
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    setGenerating(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch('/api/contracts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate',
          companyId: currentCompany.id,
          templateId,
          language: contractLanguage,
          title,
          jurisdiction: terms.jurisdiction || terms.governingLaw,
          partyA,
          partyB,
          terms,
        }),
      })
      const payload = await response.json().catch(() => ({})) as { document?: GeneratedContractDocument; error?: string }

      if (!response.ok || !payload.document) {
        throw new Error(payload.error || 'contract_generation_failed')
      }

      setDocument(payload.document)
      setTitle((current) => current || payload.document?.title || '')
      setMessage(t('contracts.generated'))
    } catch (generateError) {
      const code = generateError instanceof Error ? generateError.message : ''
      setError(code === 'rate_limited' ? t('contracts.rateLimited') : t('contracts.generationFailed'))
    } finally {
      setGenerating(false)
    }
  }

  async function handleRewriteClause(clause: ContractClause, action: RewriteAction) {
    if (!currentCompany || rewritingClauseId) return
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    setRewritingClauseId(clause.id)
    setError('')

    try {
      const response = await fetch('/api/contracts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'rewrite_clause',
          companyId: currentCompany.id,
          language: contractLanguage,
          rewriteAction: t(`contracts.rewrite.${action}`),
          clause: {
            heading: clause.heading,
            body: clause.body,
          },
        }),
      })
      const payload = await response.json().catch(() => ({})) as { clause?: { heading: string; body: string }; error?: string }
      if (!response.ok || !payload.clause) throw new Error(payload.error || 'contract_generation_failed')
      updateClause(clause.id, payload.clause)
      setMessage(t('contracts.clauseRewritten'))
    } catch {
      setError(t('contracts.generationFailed'))
    } finally {
      setRewritingClauseId(null)
    }
  }

  async function handleSave(nextStatus: ContractStatus = status) {
    if (!currentCompany || saving) return
    if (editingId && contracts.some((contract) => contract.id === editingId && contract.status === 'finalized')) {
      setError(t('contracts.finalizedReadOnly'))
      return
    }
    if (!title.trim()) {
      setError(t('contracts.titleRequired'))
      return
    }

    if (!isOnline) {
      if (editingId || nextStatus === 'finalized') {
        setError(t('offline.requiresConnection'))
        return
      }
      try {
        await saveContractDraft({ clientId, templateId, contractLanguage, title, status: 'draft', partyA, partyB, terms, document })
        setMessage(t('offline.savedLocally'))
      } catch {
        setError(t('offline.storageUnavailable'))
      }
      return
    }

    setSaving(true)
    setError('')
    setMessage('')

    const nextDocument = {
      ...document,
      title: document.title || title,
    }
    const payload = {
      company_id: currentCompany.id,
      client_id: clientId || null,
      reference: editingId ? undefined : reference,
      template_type: templateId,
      language: contractLanguage,
      title: title.trim(),
      status: nextStatus,
      effective_date: terms.effectiveDate || null,
      party_a_snapshot: partyA,
      party_b_snapshot: partyB,
      terms_snapshot: terms,
      generated_document: nextDocument,
      finalized_at: nextStatus === 'finalized' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }

    try {
      const query = editingId
        ? supabase.from('contracts').update(payload).eq('id', editingId).eq('company_id', currentCompany.id).select('*').single()
        : supabase.from('contracts').insert(payload).select('*').single()

      const { data, error: saveError } = await query
      if (saveError) throw saveError

      const saved = parseContractRow(data as Record<string, unknown>)
      setContracts((current) => [saved, ...current.filter((contract) => contract.id !== saved.id)])
      setEditingId(saved.id)
      setReference(saved.reference)
      setStatus(saved.status)
      if (saved.status === 'finalized') {
        setViewingContract(saved)
        setEditorVisible(false)
      }

      await supabase.from('contract_versions').insert({
        contract_id: saved.id,
        company_id: currentCompany.id,
        version_kind: nextStatus === 'finalized' ? 'finalized' : 'draft',
        title: saved.title,
        generated_document: nextDocument,
      })

      if (!editingId) void discardContractDraft().catch(() => undefined)

      setMessage(nextStatus === 'finalized' ? t('contracts.finalizedMessage') : t('contracts.saved'))
    } catch (saveError) {
      const record = saveError as { code?: string }
      setError(record.code === '42P01' || record.code === 'PGRST205'
        ? t('contracts.databaseRequired')
        : t('contracts.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function archiveContract(contract: ContractRow) {
    if (!currentCompany) return
    if (!isOnline) {
      setError(t('offline.requiresConnection'))
      return
    }
    const confirmed = window.confirm(t('contracts.archiveConfirm'))
    if (!confirmed) return

    const { error: archiveError } = await supabase
      .from('contracts')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .eq('id', contract.id)
      .eq('company_id', currentCompany.id)

    if (archiveError) {
      setError(t('contracts.saveFailed'))
      return
    }

    setContracts((current) => current.filter((item) => item.id !== contract.id))
    if (editingId === contract.id) resetEditor()
    setMessage(t('contracts.archivedMessage'))
  }

  function printContract() {
    window.print()
  }

  const partyLabels = {
    name: t('contracts.party.name'),
    company: t('contracts.party.company'),
    legalForm: t('contracts.party.legalForm'),
    representative: t('contracts.party.representative'),
    street: t('contracts.party.street'),
    houseNumber: t('contracts.party.houseNumber'),
    postalCode: t('contracts.party.postalCode'),
    city: t('contracts.party.city'),
    region: t('contracts.party.region'),
    address: t('contracts.party.address'),
    country: t('contracts.party.country'),
    email: t('contracts.party.email'),
    phone: t('contracts.party.phone'),
    taxNumber: t('contracts.party.taxNumber'),
    vatId: t('contracts.party.vatId'),
    commercialRegister: t('contracts.party.commercialRegister'),
    registerCourt: t('contracts.party.registerCourt'),
    registrationNumber: t('contracts.party.registrationNumber'),
    professionalRegulatoryInfo: t('contracts.party.professionalRegulatoryInfo'),
    additionalLegalText: t('contracts.party.additionalLegalText'),
    legacyTaxId: t('contracts.party.legacyTaxId'),
  }
  const displayedContract = viewingContract
  const displayedReference = displayedContract?.reference ?? reference
  const displayedTitle = displayedContract
    ? displayedContract.generated_document.title || displayedContract.title
    : document.title || title
  const displayedPartyA = displayedContract?.party_a_snapshot ?? partyA
  const displayedPartyB = displayedContract?.party_b_snapshot ?? partyB
  const displayedDocument = displayedContract?.generated_document ?? document

  if (companyLoading || loading) {
    return <PageContainer><PageHeader title={t('contracts.title')} /><div role="status" aria-label={t("common.loading")}><LoadingSkeleton /></div></PageContainer>
  }

  if (!currentCompany) {
    return <PageContainer><PageHeader title={pageMode === 'create' ? t('contracts.create') : t('contracts.title')} /><EmptyState icon={FileText} title={t('common.noWorkspaceSelected')} /></PageContainer>
  }

  return (
    <PageContainer className="max-w-7xl print:max-w-none print:px-0 print:py-0">
      <div className="print:hidden">
        <PageHeader className={pageMode === 'create' ? undefined : crmHeader}
          title={pageMode === 'create' ? t('contracts.create') : t('contracts.title')}
          description={t('contracts.description')}
        >
          {pageMode === 'create' ? (
            <Link href="/app/contracts">
              <Button type="button" variant="outline">{t('contracts.savedContracts')}</Button>
            </Link>
          ) : (
            <Button asChild>
              <Link href={getContractsCreateRedirect(null)}><Plus className="h-4 w-4" />{t('contracts.create')}</Link>
            </Button>
          )}
        </PageHeader>

        {message && <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-700">{message}</div>}
        {error && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <div className={`mb-6 grid gap-4 ${pageMode === 'create' || !editorVisible ? 'xl:grid-cols-1' : 'xl:grid-cols-[minmax(280px,360px)_1fr]'}`}>
          {pageMode !== 'create' && (
          <section aria-label={t('contracts.savedContracts')} className="min-w-0 space-y-3">
            <p className="text-sm text-slate-600">{t('contracts.legalNotice')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <FinanceSearchInput value={search} onChange={setSearch} label={t('contracts.searchPlaceholder')} placeholder={t('contracts.searchPlaceholder')} />
              <div className="min-w-0 flex-1 basis-40 lg:max-w-56">
                <AppSelect
                  value={statusFilter}
                  onChange={setStatusFilter}
                  ariaLabel={t('contracts.status')}
                  options={[
                    { value: 'all', label: t('common.all') },
                    ...contractStatuses.map((item) => ({ value: item, label: t(`contracts.status.${item}`) })),
                  ]}
                />
              </div>
              <details className="group contents">
                <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md border bg-white px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">
                  {t('common.filters')} ({[languageFilter, templateFilter, clientFilter].filter(value => value !== 'all').length})
                  <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
                </summary>
                <div className={editorVisible ? 'grid w-full gap-2' : 'grid w-full gap-2 md:grid-cols-3'}>
                  <AppSelect
                    value={languageFilter}
                    onChange={setLanguageFilter}
                    ariaLabel={t('contracts.contractLanguage')}
                    options={[
                      { value: 'all', label: t('common.all') },
                      ...contractLanguages.map((item) => ({ value: item, label: getLanguageName(item) })),
                    ]}
                  />
                  <AppSelect
                    value={templateFilter}
                    onChange={setTemplateFilter}
                    ariaLabel={t('contracts.template')}
                    options={[
                      { value: 'all', label: t('common.all') },
                      ...contractTemplates.map((item) => ({ value: item.id, label: t(item.labelKey) })),
                    ]}
                  />
                  <AppSelect
                    value={clientFilter}
                    onChange={setClientFilter}
                    ariaLabel={t('contracts.client')}
                    options={[
                      { value: 'all', label: t('common.all') },
                      ...clients.map((client) => ({ value: client.id, label: client.name })),
                    ]}
                  />
                </div>
              </details>
            </div>
            {filteredContracts.length === 0 ? (
                  <EmptyState icon={FileText} title={t('contracts.empty')} description={t('contracts.emptyDescription')} />
            ) : (
              <div className="@container">
                <table className="block w-full text-left text-sm @min-[54rem]:table @min-[54rem]:border @min-[54rem]:bg-white">
                  <thead className="sr-only bg-slate-50 text-xs text-slate-600 @min-[54rem]:not-sr-only">
                    <tr className="[&_th]:px-2 [&_th]:py-3 [&_th]:font-medium">
                      <th scope="col">{t('contracts.contractTitle')}</th>
                      <th scope="col">{t('contracts.reference')}</th>
                      <th scope="col">{t('contracts.client')}</th>
                      <th scope="col">{t('contracts.status')}</th>
                      <th scope="col">{t('contracts.contractLanguage')}</th>
                      <th scope="col">{t('workspaces.createdAt')}</th>
                      <th scope="col">{t('clients.crm.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="grid gap-2 @min-[54rem]:table-row-group">
                    {filteredContracts.map(contract => {
                      const client = clients.find(item => item.id === contract.client_id)
                      const customer = contract.party_b_snapshot.company || contract.party_b_snapshot.name || client?.client_company || client?.name
                      const created = Date.parse(contract.created_at)
                      return (
                        <tr key={contract.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-slate-200 bg-white p-3 [overflow-wrap:anywhere] @min-[54rem]:table-row @min-[54rem]:[&_td]:p-2">
                          <td className="col-span-2 font-semibold">{contract.title}</td>
                          <td className="text-slate-600">{contract.reference}</td>
                          <td className="col-span-2">{customer || '—'}</td>
                          <td className="col-start-2 row-start-2 justify-self-end"><span className={crmBadge}>{t(`contracts.status.${contract.status}`)}</span></td>
                          <td>{getLanguageName(contract.language)}</td>
                          <td className="text-slate-600 tabular-nums">
                            <span className="block text-xs @min-[54rem]:hidden">{t('workspaces.createdAt')}</span>
                            {Number.isFinite(created) ? <time dateTime={contract.created_at}>{new Date(created).toLocaleDateString(locale)}</time> : '—'}
                          </td>
                          <td className="col-span-2">
                            <div className="flex items-center justify-end gap-1">
                            <Button size="sm" variant="outline" onClick={() => { setViewingContract(contract); setEditorVisible(false); setRefreshProposal(null) }}>
                              {t('contracts.view')}
                            </Button>
                            <CrmActions name={contract.reference}>
                              <Button size="sm" variant="outline" onClick={() => contract.status === 'finalized' ? createNewVersion(contract) : editContract(contract)}>
                                {contract.status === 'finalized' ? t('contracts.newVersion') : t('common.edit')}
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => duplicateContract(contract)}>
                                <Copy className="h-4 w-4" />
                                {t('contracts.duplicate')}
                              </Button>
                              <Link href={`/app/invoices?contractId=${encodeURIComponent(contract.id)}`}>
                                <Button size="sm" variant="outline">
                                  <FileText className="h-4 w-4" />
                                  {t('contracts.createInvoice')}
                                </Button>
                              </Link>
                              <Button size="sm" variant="outline" onClick={() => {
                                setViewingContract(contract)
                                setEditorVisible(false)
                                setRefreshProposal(null)
                                window.requestAnimationFrame(() => window.print())
                              }}>
                                <Printer className="h-4 w-4" />
                                {t('common.print')}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => archiveContract(contract)}>
                                <Archive className="h-4 w-4" />
                                {t('contracts.archive')}
                              </Button>
                          </CrmActions>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )}

          {viewingContract && (
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">{viewingContract.title}</CardTitle>
                <CardDescription>{viewingContract.reference} · {t(`contracts.status.${viewingContract.status}`)}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {viewingContract.status === 'finalized' && <Button type="button" variant="outline" onClick={() => createNewVersion(viewingContract)}>{t('contracts.newVersion')}</Button>}
                  {viewingContract.status === 'draft' && <Button type="button" variant="outline" onClick={() => editContract(viewingContract)}>{t('common.edit')}</Button>}
                  <Button type="button" variant="outline" onClick={printContract}><Printer className="h-4 w-4" />{t('contracts.exportPdf')}</Button>
                  <Button type="button" variant="ghost" onClick={() => setViewingContract(null)}>{t('contracts.closePreview')}</Button>
                </div>
                <ContractDocumentContent
                  reference={viewingContract.reference}
                  title={viewingContract.generated_document.title || viewingContract.title}
                  partyA={viewingContract.party_a_snapshot}
                  partyB={viewingContract.party_b_snapshot}
                  terms={viewingContract.terms_snapshot}
                  document={viewingContract.generated_document}
                  legalNotice={t('contracts.legalNotice')}
                  labels={partyLabels}
                  formatCountry={(value) => formatCountryValue(value, locale)}
                  t={t}
                />
              </CardContent>
            </Card>
          )}

          {!viewingContract && (pageMode === 'create' || editorVisible) && (
          <Card ref={editorRef} tabIndex={-1} className="outline-none">
            <CardHeader>
              <CardTitle className="text-xl">{editingId ? t('contracts.edit') : t('contracts.create')}</CardTitle>
              <CardDescription>{t('contracts.editorDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 space-y-4 p-3 sm:p-5 [&_input]:scroll-my-28 [&_textarea]:scroll-my-28">
              {!editingId && contractDraft && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>{t('offline.localDraft')}</strong>
                  <span>{isOnline ? t('offline.draftRestored') : t('offline.savedLocally')}</span>
                  <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => void discardContractDraft().then(() => {
                    resetEditor()
                    setMessage('')
                  })}>{t('offline.discardDraft')}</Button>
                </div>
              )}
              <fieldset className="grid min-w-0 gap-3 md:grid-cols-2">
                <legend className="mb-2 font-semibold">{t('contracts.client')} · {t('contracts.statusLabel')}</legend>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.client')}</span>
                  <AppSelect
                    value={refreshProposal?.linkedClientId ?? clientId}
                    onChange={handleClientChange}
                    options={[{ value: '', label: t('contracts.manualParty') }, ...clients.map((client) => ({ value: client.id, label: client.name }))]}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.statusLabel')}</span>
                  <AppSelect
                    value={status}
                    onChange={(value) => setStatus(value as ContractStatus)}
                    disabled={!isOnline}
                    options={contractStatuses.filter((item) => item !== 'archived').map((item) => ({ value: item, label: t(`contracts.status.${item}`) }))}
                  />
                </label>
              </fieldset>
              <fieldset className="grid min-w-0 gap-3 md:grid-cols-2">
                <legend className="mb-2 font-semibold">{t('contracts.template')} · {t('contracts.contractLanguage')}</legend>
                <label className="space-y-1 md:col-span-2">
                  <span className="text-sm font-medium">{t('contracts.contractTitle')}</span>
                  <input value={title} onChange={(event) => setTitle(event.target.value)} className="w-full rounded-md border px-3 py-2 text-sm" />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.template')}</span>
                  <AppSelect
                    value={templateId}
                    onChange={(value) => setTemplateId(value as ContractTemplateId)}
                    options={contractTemplates.map((item) => ({ value: item.id, label: t(item.labelKey) }))}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.contractLanguage')}</span>
                  <AppSelect
                    value={contractLanguage}
                    onChange={(value) => setContractLanguage(value as ContractLanguage)}
                    options={contractLanguages.map((item) => ({ value: item, label: getLanguageName(item) }))}
                  />
                </label>
              </fieldset>

              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                {t('contracts.legalNotice')}
              </div>

              <section className="grid gap-4 lg:grid-cols-2">
                <PartyEditor title={t('contracts.serviceProvider')} party={partyA} onChange={setPartyA} t={t} />
                <PartyEditor title={t('contracts.clientCustomer')} party={partyB} onChange={setPartyB} t={t} />
              </section>

              {legalLoadFailed && <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t('contracts.partySourceUnavailable')}</p>}

              {editingId && status === 'draft' && (
                <section className="space-y-3 rounded-md border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-slate-600">{t('contracts.refreshPartyDetailsDescription')}</p>
                    <Button type="button" size="sm" variant="outline" onClick={proposePartyRefresh} disabled={!companyLegal || legalLoadFailed}>{t('contracts.refreshPartyDetails')}</Button>
                  </div>
                  {refreshProposal && (
                    <div className="space-y-3" aria-live="polite">
                      <h4 className="font-medium">{t('contracts.refreshPartyDetailsReview')}</h4>
                      {([['partyA', partyA, refreshProposal.partyA], ['partyB', partyB, refreshProposal.partyB]] as const).map(([key, current, next]) => {
                        const changed = contractPartyFields.filter((field) => current[field] !== next[field])
                        if (changed.length === 0) return null
                        return <div key={key} className="space-y-2 text-sm">
                          <strong>{key === 'partyA' ? t('contracts.serviceProvider') : t('contracts.clientCustomer')}</strong>
                          {changed.map((field) => <p key={field} className="break-words"><span className="font-medium">{t(`contracts.party.${field}`)}:</span> {current[field] || t('contracts.valueEmpty')} → {next[field] || t('contracts.valueEmpty')}</p>)}
                        </div>
                      })}
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" onClick={applyPartyRefresh}>{t('contracts.applyPartyRefresh')}</Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setRefreshProposal(null)}>{t('common.cancel')}</Button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <section>
                <h3 className="mb-3 text-lg font-semibold">{t('contracts.terms')}</h3>
                <p className="mb-4 text-sm text-slate-500">{t(template.descriptionKey)}</p>
                <div className="grid gap-3 md:grid-cols-2">
                  {template.fields.map((field) => (
                    <label key={field.key} className={`space-y-1 ${['projectDescription', 'scope', 'deliverables', 'milestones', 'additionalClauses', 'customNotes'].includes(field.key) ? 'md:col-span-2' : ''}`}>
                      <span className="text-sm font-medium">
                        {t(`contracts.field.${field.key}`)}
                        {field.required && <span className="text-red-600"> *</span>}
                      </span>
                      {['projectDescription', 'scope', 'deliverables', 'milestones', 'additionalClauses', 'customNotes', 'intellectualProperty', 'confidentiality', 'termination', 'liability'].includes(field.key) ? (
                        <textarea
                          value={terms[field.key]}
                          onChange={(event) => setTerms((current) => ({ ...current, [field.key]: event.target.value }))}
                          className="min-h-24 w-full rounded-md border px-3 py-2 text-sm"
                        />
                      ) : (
                        <input
                          type={field.key.toLowerCase().includes('date') ? 'date' : 'text'}
                          value={terms[field.key]}
                          onChange={(event) => setTerms((current) => ({ ...current, [field.key]: event.target.value }))}
                          className="w-full rounded-md border px-3 py-2 text-sm"
                        />
                      )}
                    </label>
                  ))}
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">{t('contracts.document')}</h3>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={handleGenerate} disabled={generating}>
                      {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      {t('contracts.generateDraft')}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setDocument((current) => ({ ...current, clauses: [...current.clauses, createClause()] }))}>
                      <Plus className="h-4 w-4" />
                      {t('contracts.addClause')}
                    </Button>
                  </div>
                </div>

                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.documentTitle')}</span>
                  <input value={document.title} onChange={(event) => setDocument((current) => ({ ...current, title: event.target.value }))} className="w-full rounded-md border px-3 py-2 text-sm" />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.introduction')}</span>
                  <textarea value={document.introduction} onChange={(event) => setDocument((current) => ({ ...current, introduction: event.target.value }))} className="min-h-24 w-full rounded-md border px-3 py-2 text-sm" />
                </label>

                <div className="space-y-3">
                  {document.clauses.map((clause, index) => (
                    <div key={clause.id} className="rounded-md border border-slate-200 p-3">
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <GripVertical className="h-4 w-4 text-slate-400" />
                        <span className="text-sm font-medium">{t('contracts.clause')} {index + 1}</span>
                        <div className="ml-auto flex flex-wrap gap-1">
                          <Button type="button" size="sm" variant="ghost" onClick={() => moveClause(clause.id, -1)} disabled={index === 0}>↑</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => moveClause(clause.id, 1)} disabled={index === document.clauses.length - 1}>↓</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setDocument((current) => ({ ...current, clauses: current.clauses.filter((item) => item.id !== clause.id) }))}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      <input value={clause.heading} onChange={(event) => updateClause(clause.id, { heading: event.target.value })} className="mb-2 w-full rounded-md border px-3 py-2 text-sm font-medium" placeholder={t('contracts.clauseHeading')} />
                      <textarea value={clause.body} onChange={(event) => updateClause(clause.id, { body: event.target.value })} className="min-h-32 w-full rounded-md border px-3 py-2 text-sm" placeholder={t('contracts.clauseBody')} />
                      <div className="mt-2 flex flex-wrap gap-2">
                        {rewriteActions.map((action) => (
                          <Button key={action} type="button" size="sm" variant="outline" onClick={() => handleRewriteClause(clause, action)} disabled={rewritingClauseId !== null}>
                            {rewritingClauseId === clause.id && <Loader2 className="h-4 w-4 animate-spin" />}
                            {t(`contracts.rewrite.${action}`)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('contracts.closing')}</span>
                  <textarea value={document.closing} onChange={(event) => setDocument((current) => ({ ...current, closing: event.target.value }))} className="min-h-20 w-full rounded-md border px-3 py-2 text-sm" />
                </label>
              </section>

              <section className="space-y-3">
                <h3 className="text-lg font-semibold">{t('contracts.preview')}</h3>
                <ContractDocumentContent
                  reference={editingId ? contracts.find((contract) => contract.id === editingId)?.reference ?? reference : reference}
                  title={document.title || title}
                  partyA={partyA}
                  partyB={partyB}
                  terms={terms}
                  document={document}
                  legalNotice={t('contracts.legalNotice')}
                  labels={partyLabels}
                  formatCountry={(value) => formatCountryValue(value, locale)}
                  t={t}
                />
              </section>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-white py-3 pb-[calc(.75rem+env(safe-area-inset-bottom))] lg:sticky lg:bottom-0 lg:z-10 [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal">
                <Button type="button" variant="outline" onClick={printContract}>
                  <Printer className="h-4 w-4" />
                  {t('contracts.exportPdf')}
                </Button>
                <Button type="button" variant="outline" onClick={() => handleSave('draft')} disabled={saving}>
                  <Save className="h-4 w-4" />
                  {saving ? t('common.loading') : t('contracts.saveDraft')}
                </Button>
                <Button type="button" onClick={() => handleSave('finalized')} disabled={saving || !isOnline}>
                  {saving ? t('common.loading') : t('contracts.finalize')}
                </Button>
              </div>
            </CardContent>
          </Card>
          )}
        </div>
      </div>

      <PrintableContract
        reference={displayedReference}
        title={displayedTitle}
        partyA={displayedPartyA}
        partyB={displayedPartyB}
        terms={displayedContract?.terms_snapshot ?? terms}
        document={displayedDocument}
        legalNotice={t('contracts.legalNotice')}
        labels={partyLabels}
        formatCountry={(value) => formatCountryValue(value, locale)}
        t={t}
      />
    </PageContainer>
  )
}

export default function ContractsPage() {
  return <ContractsWorkspace initialMode="saved" />
}

function PartyEditor({
  title,
  party,
  onChange,
  t,
}: {
  title: string
  party: ContractPartySnapshot
  onChange: (party: ContractPartySnapshot) => void
  t: (key: string) => string
}) {
  const update = (key: keyof ContractPartySnapshot, value: string) => onChange({ ...party, [key]: value })
  const fields: Array<keyof ContractPartySnapshot> = [...contractPartyFields.filter((field) => field !== 'country'), 'taxId']

  return (
    <div className="rounded-md border border-slate-200 p-3">
      <h3 className="mb-3 text-base font-semibold">{title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {fields.map((field) => (
          <label key={field} className="space-y-1">
            <span className="text-sm font-medium">{t(field === 'taxId' ? 'contracts.party.legacyTaxId' : `contracts.party.${field}`)}</span>
            {field === 'address' ? (
              <textarea value={party[field]} onChange={(event) => update(field, event.target.value)} className="min-h-20 w-full rounded-md border px-3 py-2 text-sm" />
            ) : (
              <input value={party[field]} onChange={(event) => update(field, event.target.value)} className="w-full rounded-md border px-3 py-2 text-sm" />
            )}
          </label>
        ))}
        <CountrySelector label={t('contracts.party.country')} value={party.country} onChange={(value) => update('country', value)} />
      </div>
    </div>
  )
}

function ContractDocumentContent({
  reference,
  title,
  partyA,
  partyB,
  terms,
  document,
  legalNotice,
  labels,
  formatCountry,
  t,
}: {
  reference: string
  title: string
  partyA: ContractPartySnapshot
  partyB: ContractPartySnapshot
  terms: ContractTerms
  document: GeneratedContractDocument
  legalNotice: string
  labels: Parameters<typeof getContractPartyLines>[1]
  formatCountry: (value: string) => string
  t: (key: string) => string
}) {
  return (
    <article className="rounded-md border bg-white p-5 text-slate-950 sm:p-8 print:border-0 print:p-0">
      <header className="mb-8 border-b pb-4">
        <p className="text-sm uppercase tracking-wide">{reference}</p>
        <h1 className="mt-2 text-3xl font-bold">{title || document.title}</h1>
      </header>
      <section className="mb-8 grid grid-cols-1 gap-6 text-sm sm:grid-cols-2 sm:gap-8 print:grid-cols-2 print:gap-8">
        <div>
          <h2 className="mb-2 text-base font-semibold">{t('contracts.serviceProvider')}</h2>
          <PartyPrint party={partyA} labels={labels} formatCountry={formatCountry} />
        </div>
        <div>
          <h2 className="mb-2 text-base font-semibold">{t('contracts.clientCustomer')}</h2>
          <PartyPrint party={partyB} labels={labels} formatCountry={formatCountry} />
        </div>
      </section>
      <section className="mb-8 space-y-2 text-sm">
        <h2 className="text-base font-semibold">{t('contracts.terms')}</h2>
        {Object.entries(terms).filter(([, value]) => Boolean(value.trim())).map(([key, value]) => (
          <p key={key} className="whitespace-pre-wrap break-words"><span className="font-medium">{t(`contracts.field.${key}`)}:</span> {value}</p>
        ))}
      </section>
      {document.introduction && <p className="mb-6 whitespace-pre-wrap leading-7">{document.introduction}</p>}
      <section className="space-y-6">
        {document.clauses.map((clause, index) => (
          <div key={clause.id} className="break-inside-avoid">
            <h2 className="mb-2 text-lg font-semibold">{index + 1}. {clause.heading}</h2>
            <p className="whitespace-pre-wrap leading-7">{clause.body}</p>
          </div>
        ))}
      </section>
      {document.closing && <p className="mt-8 whitespace-pre-wrap leading-7">{document.closing}</p>}
      <section className="mt-12 grid grid-cols-2 gap-10 text-sm">
        <SignatureBlock title={t('contracts.serviceProvider')} t={t} />
        <SignatureBlock title={t('contracts.clientCustomer')} t={t} />
      </section>
      <footer className="mt-10 border-t pt-4 text-xs text-slate-600">
        {legalNotice}
      </footer>
    </article>
  )
}

function PrintableContract(props: ComponentProps<typeof ContractDocumentContent>) {
  return <div className="print-area"><ContractDocumentContent {...props} /></div>
}

function PartyPrint({ party, labels, formatCountry }: { party: ContractPartySnapshot; labels: Parameters<typeof getContractPartyLines>[1]; formatCountry: (value: string) => string }) {
  return (
    <div className="space-y-1">
      {getContractPartyLines({ ...party, country: formatCountry(party.country) }, labels).map(({ label, value }) => (
        <p key={`${label}-${value}`} className="break-words"><span className="font-medium">{label}:</span> {value}</p>
      ))}
    </div>
  )
}

function SignatureBlock({ title, t }: { title: string; t: (key: string) => string }) {
  return (
    <div className="space-y-6">
      <p className="font-semibold">{title}</p>
      <div className="border-b border-black pb-6" />
      <div className="grid grid-cols-2 gap-4">
        <p>{t('contracts.signatureName')}</p>
        <p>{t('contracts.signatureDate')}</p>
      </div>
    </div>
  )
}
