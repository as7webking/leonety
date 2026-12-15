'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Download, FileUp, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { PageContainer, PageHeader } from '@/components'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { getIncomingEInvoiceMessages } from '@/lib/incoming-e-invoice-i18n'

type IncomingDocument = {
  id: string; original_filename: string; mime_type: string; sha256: string
  syntax: string | null; profile_id: string | null; profile_specification_id: string | null
  processing_status: 'valid' | 'invalid' | 'duplicate'; duplicate_of: string | null; created_at: string
  invoice_data: { summary?: { seller?: { name?: string; vatId?: string }; number?: string; issueDate?: string; dueDate?: string; currency?: string; payableAmount?: string; taxInclusiveTotal?: string }; sellerAddress?: string[]; lines?: Array<{ id?: string; description?: string; quantity?: string; unitCode?: string; netAmount?: string; vatCategoryCode?: string; vatRate?: string }>; vatBreakdown?: Array<{ category?: string; rate?: string; taxableAmount?: string; taxAmount?: string }> }
  validation_report: { source?: { type?: string }; errors?: Array<{ id?: string; message?: string }>; warnings?: Array<{ id?: string; message?: string }>; pdfXmlComparison?: string | null }
}

export default function IncomingEInvoicesPage() {
  const { currentCompany } = useCompany()
  const { locale } = useI18n()
  const t = getIncomingEInvoiceMessages(locale)
  const [documents, setDocuments] = useState<IncomingDocument[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!currentCompany) { setDocuments([]); setLoading(false); return }
    setLoading(true)
    try {
      const response = await fetch(`/api/incoming-e-invoices?companyId=${encodeURIComponent(currentCompany.id)}`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error === 'migration_required' ? 'migration_required' : 'load_failed')
      setDocuments(result.documents ?? [])
    } catch (caught) { setError(caught instanceof Error && caught.message === 'migration_required' ? 'migration_required' : 'load_failed') }
    finally { setLoading(false) }
  }, [currentCompany])

  useEffect(() => { void load() }, [load])

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompany || !file) return
    setBusy(true); setError('')
    const body = new FormData(); body.set('companyId', currentCompany.id); body.set('file', file)
    try {
      const response = await fetch('/api/incoming-e-invoices', { method: 'POST', body })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'upload_failed')
      setSelected(result.id); setFile(null)
      const input = document.getElementById('incoming-einvoice-file') as HTMLInputElement | null
      if (input) input.value = ''
      await load()
    } catch { setError('upload_failed') }
    finally { setBusy(false) }
  }

  async function openOriginal(documentId: string) {
    if (!currentCompany) return
    const response = await fetch(`/api/incoming-e-invoices/${documentId}?companyId=${encodeURIComponent(currentCompany.id)}`, { cache: 'no-store' })
    const result = await response.json()
    if (!response.ok) { setError('open_failed'); return }
    window.open(result.url, '_blank', 'noopener,noreferrer')
  }

  return <PageContainer>
    <PageHeader title={t.title} description={currentCompany ? `${t.description} ${t.original}` : t.noWorkspace}>
      <Button asChild variant="outline"><Link href="/app/expenses">{t.back}</Link></Button>
    </PageHeader>
    {currentCompany && <Card className="mb-5"><CardContent className="p-4">
      <form onSubmit={(event) => void upload(event)} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="min-w-0 flex-1 space-y-1"><span className="text-sm font-medium">{t.upload}</span>
          <input id="incoming-einvoice-file" type="file" accept=".xml,.pdf,application/xml,text/xml,application/pdf" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="block w-full text-sm" />
        </label>
        <Button type="submit" disabled={busy || !file}>{busy ? <LoaderCircle className="animate-spin" /> : <FileUp />}{t.submit}</Button>
      </form>
    </CardContent></Card>}
    {error && <p role="alert" className="mb-4 text-sm text-red-700">{error === 'migration_required' ? t.migration : t.error}</p>}
    {loading ? <p role="status">{t.loading}</p> : !documents.length ? <p className="py-8 text-center text-sm text-slate-500">{t.empty}</p> : <div className="divide-y rounded-md border bg-white">
      {documents.map((document) => {
        const summary = document.invoice_data?.summary
        const isSelected = selected === document.id
        return <section key={document.id} className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <button type="button" className="min-w-0 text-left" onClick={() => setSelected(isSelected ? null : document.id)} aria-expanded={isSelected}>
              <span className="block break-all font-medium">{summary?.seller?.name || document.original_filename} · {summary?.number || '—'}</span>
              <span className="text-sm text-slate-600">{summary?.issueDate || '—'} · {summary?.payableAmount || '—'} {summary?.currency || ''} · {document.processing_status === 'valid' ? t.valid : document.processing_status === 'duplicate' ? t.duplicate : t.invalid}</span>
            </button>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void openOriginal(document.id)}><Download />{t.open}</Button>
              {document.processing_status === 'valid' && summary?.taxInclusiveTotal && summary.currency && summary.issueDate && <Button asChild size="sm"><Link href={`/app/expenses?incoming=${encodeURIComponent(document.id)}`}>{t.expense}</Link></Button>}
            </div>
          </div>
          {isSelected && <div className="mt-4 grid gap-4 border-t pt-4 text-sm md:grid-cols-2">
            <dl className="grid grid-cols-2 gap-2"><dt>{t.seller}</dt><dd>{[summary?.seller?.name, summary?.seller?.vatId, ...(document.invoice_data?.sellerAddress ?? [])].filter(Boolean).join(' · ') || '—'}</dd><dt>{t.number}</dt><dd>{summary?.number || '—'}</dd><dt>{t.date}</dt><dd>{summary?.issueDate || '—'}</dd><dt>{t.due}</dt><dd>{summary?.dueDate || '—'}</dd><dt>{t.total}</dt><dd>{summary?.payableAmount || '—'} {summary?.currency || ''}</dd><dt>{t.status}</dt><dd>{document.processing_status === 'valid' ? t.valid : document.processing_status === 'duplicate' ? t.duplicate : t.invalid}</dd></dl>
            <div><h2 className="mb-2 font-semibold">{t.lines}</h2><ul className="space-y-1">{(document.invoice_data?.lines ?? []).map((line, index) => <li key={`${line.id ?? 'line'}-${index}`} className="flex justify-between gap-3"><span className="min-w-0">{line.description || line.id || '—'}{line.quantity ? ` · ${line.quantity} ${line.unitCode || ''}` : ''}</span><span className="whitespace-nowrap">{line.netAmount || '—'} {summary?.currency || ''}</span></li>)}</ul><h3 className="mb-1 mt-3 font-semibold">{t.vat}</h3>{(document.invoice_data?.vatBreakdown ?? []).map((row, index) => <p key={index}>{row.category || '—'} {row.rate ? `${row.rate}%` : ''}: {row.taxAmount || '—'} {summary?.currency || ''}</p>)}</div>
            {document.validation_report?.pdfXmlComparison && <p className="md:col-span-2 text-xs text-amber-800">{t.pdfComparison}</p>}
            {document.validation_report?.errors?.length ? <div className="md:col-span-2"><h2 className="font-semibold">{t.validation}</h2><ul className="list-inside list-disc text-red-700">{document.validation_report.errors.map((finding, i) => <li key={`${finding.id}-${i}`}>{finding.id}: {finding.message}</li>)}</ul></div> : null}
          </div>}
        </section>
      })}
    </div>}
  </PageContainer>
}
