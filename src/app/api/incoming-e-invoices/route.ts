import { createHash, randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { decodeXml, isPdf } from '@sweberdev/summand'
import { z } from 'zod'
import {
  analyzeIncomingEInvoice,
  INCOMING_EINVOICE_BUCKET,
  INCOMING_EINVOICE_MAX_BYTES,
  sanitizeIncomingInvoiceFilename,
} from '@/lib/incoming-e-invoice'
import { authorizeIncomingEInvoiceWorkspace } from '@/lib/incoming-e-invoice-server'

export const runtime = 'nodejs'
export const maxDuration = 30

const querySchema = z.object({ companyId: z.string().uuid() })

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  const access = await authorizeIncomingEInvoiceWorkspace(parsed.data.companyId)
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const { data, error } = await access.admin.from('incoming_einvoice_documents')
    .select('id, original_filename, mime_type, size_bytes, sha256, syntax, profile_id, profile_specification_id, processing_status, invoice_data, validation_report, duplicate_of, created_at')
    .eq('company_id', parsed.data.companyId).order('created_at', { ascending: false }).limit(200)
  if (error) return NextResponse.json({ error: error.code === '42P01' || error.code === 'PGRST205' ? 'migration_required' : 'documents_load_failed' }, { status: 503 })
  return NextResponse.json({ documents: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  const declaredLength = Number(request.headers.get('content-length'))
  if (!Number.isFinite(declaredLength) || declaredLength <= 0 || declaredLength > INCOMING_EINVOICE_MAX_BYTES + 128 * 1024) {
    return NextResponse.json({ error: 'file_size_limit' }, { status: 413 })
  }
  const form = await request.formData().catch(() => null)
  const companyId = form?.get('companyId')
  const file = form?.get('file')
  const parsed = z.object({ companyId: z.string().uuid() }).safeParse({ companyId })
  if (!parsed.success || !(file instanceof File)) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  if (file.size < 1 || file.size > INCOMING_EINVOICE_MAX_BYTES) return NextResponse.json({ error: 'file_size_limit' }, { status: 413 })

  const access = await authorizeIncomingEInvoiceWorkspace(parsed.data.companyId)
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pdf = isPdf(bytes)
  let xmlText = ''
  if (!pdf) {
    try { xmlText = decodeXml(bytes) } catch { return NextResponse.json({ error: 'unsupported_file_content' }, { status: 415 }) }
    if (!/^\s*(?:<\?xml\b|<[A-Za-z_:])/i.test(xmlText)) return NextResponse.json({ error: 'unsupported_file_content' }, { status: 415 })
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const { data: sameFile, error: duplicateCheckError } = await access.admin.from('incoming_einvoice_documents').select('id')
    .eq('company_id', parsed.data.companyId).eq('sha256', sha256).limit(1).maybeSingle()
  if (duplicateCheckError) return NextResponse.json({ error: 'duplicate_check_failed' }, { status: 503 })

  let analysis: ReturnType<typeof analyzeIncomingEInvoice> | null = null
  let failure: string | null = null
  try { analysis = analyzeIncomingEInvoice(bytes) } catch (error) {
    failure = error instanceof Error ? error.message.slice(0, 120) : 'processing_failed'
  }
  let duplicateOf = sameFile?.id ?? null
  if (!duplicateOf && analysis?.invoice.summary.number) {
    const summary = analysis.invoice.summary
    const { data: candidates, error: candidateError } = await access.admin.from('incoming_einvoice_documents')
      .select('id, invoice_data').eq('company_id', parsed.data.companyId)
      .eq('invoice_data->summary->>number', summary.number).limit(25)
    if (candidateError) return NextResponse.json({ error: 'duplicate_check_failed' }, { status: 503 })
    const sellerKey = (summary.seller.vatId || summary.seller.name || '').trim().toLocaleLowerCase('en')
    duplicateOf = candidates?.find((candidate) => {
      const prior = (candidate.invoice_data as { summary?: { seller?: { vatId?: string; name?: string } } } | null)?.summary?.seller
      return sellerKey && sellerKey === (prior?.vatId || prior?.name || '').trim().toLocaleLowerCase('en')
    })?.id ?? null
  }
  const storagePath = `${parsed.data.companyId}/${randomUUID()}-${sanitizeIncomingInvoiceFilename(file.name)}`
  const mimeType = pdf ? 'application/pdf' : (file.type === 'text/xml' ? 'text/xml' : 'application/xml')
  const validationPassed = Boolean(analysis?.validation.valid && analysis.validation.ruleSets.length > 0 && analysis.validation.schemas.length > 0)
  const processingStatus = duplicateOf ? 'duplicate' : validationPassed ? 'valid' : 'invalid'
  const { error: uploadError } = await access.admin.storage.from(INCOMING_EINVOICE_BUCKET)
    .upload(storagePath, bytes, { contentType: mimeType, upsert: false })
  if (uploadError) return NextResponse.json({ error: 'document_upload_failed' }, { status: 503 })

  const { data, error } = await access.admin.from('incoming_einvoice_documents').insert({
    company_id: parsed.data.companyId,
    uploaded_by: access.user.id,
    original_filename: file.name.slice(0, 255),
    mime_type: mimeType,
    size_bytes: bytes.byteLength,
    sha256,
    storage_path: storagePath,
    syntax: analysis?.detected.syntax ?? null,
    profile_id: analysis?.detected.profile.id ?? null,
    profile_specification_id: analysis?.detected.profile.specificationId ?? null,
    processing_status: processingStatus,
    invoice_data: analysis?.invoice ?? {},
    validation_report: analysis
      ? { ...analysis.validation, valid: processingStatus === 'valid', errors: validationPassed ? analysis.validation.errors : [...analysis.validation.errors, { id: 'validation_rules_not_applied', severity: 'error' }], source: { type: pdf ? 'pdf' : 'xml' }, pdfXmlComparison: pdf ? 'not_performed_structured_xml_is_authoritative' : null }
      : { valid: false, errors: [{ id: failure ?? 'processing_failed' }], warnings: [], infos: [], ruleSets: [], schemas: [], source: { type: pdf ? 'pdf' : 'xml' } },
    duplicate_of: duplicateOf,
  }).select('id, processing_status, duplicate_of').single()
  if (error) {
    await access.admin.storage.from(INCOMING_EINVOICE_BUCKET).remove([storagePath])
    return NextResponse.json({ error: error.code === '42P01' || error.code === 'PGRST205' ? 'migration_required' : 'document_save_failed' }, { status: 503 })
  }
  return NextResponse.json(data, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
