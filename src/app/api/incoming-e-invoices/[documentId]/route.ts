import { NextResponse } from 'next/server'
import { z } from 'zod'
import { INCOMING_EINVOICE_BUCKET } from '@/lib/incoming-e-invoice'
import { authorizeIncomingEInvoiceWorkspace } from '@/lib/incoming-e-invoice-server'

export const runtime = 'nodejs'

export async function GET(request: Request, context: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await context.params
  const companyId = new URL(request.url).searchParams.get('companyId') ?? ''
  if (!z.string().uuid().safeParse(documentId).success || !z.string().uuid().safeParse(companyId).success) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  }
  const access = await authorizeIncomingEInvoiceWorkspace(companyId)
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  if (new URL(request.url).searchParams.get('view') === 'data') {
    const { data: document, error } = await access.admin.from('incoming_einvoice_documents')
      .select('id, processing_status, invoice_data')
      .eq('id', documentId).eq('company_id', companyId).maybeSingle()
    if (error) return NextResponse.json({ error: 'document_load_failed' }, { status: 503 })
    if (!document) return NextResponse.json({ error: 'document_not_found' }, { status: 404 })
    return NextResponse.json({ document }, { headers: { 'Cache-Control': 'private, no-store' } })
  }
  const { data: document, error } = await access.admin.from('incoming_einvoice_documents')
    .select('storage_path, original_filename').eq('id', documentId).eq('company_id', companyId).maybeSingle()
  if (error || !document) return NextResponse.json({ error: 'document_not_found' }, { status: 404 })
  const { data, error: signedError } = await access.admin.storage.from(INCOMING_EINVOICE_BUCKET)
    .createSignedUrl(document.storage_path, 60, { download: document.original_filename })
  if (signedError) return NextResponse.json({ error: 'document_access_failed' }, { status: 503 })
  return NextResponse.json({ url: data.signedUrl, expiresIn: 60 }, { headers: { 'Cache-Control': 'private, no-store' } })
}
