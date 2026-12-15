import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CanonicalElectronicInvoice } from '@/lib/canonical-e-invoice'
import { generateXRechnungUblArtifact, XRECHNUNG_RELEASE } from '@/lib/xrechnung-ubl'
import { authorizeIncomingEInvoiceWorkspace } from '@/lib/incoming-e-invoice-server'

export const runtime = 'nodejs'
export const maxDuration = 30

const querySchema = z.object({ companyId: z.string().uuid() })
const bodySchema = z.object({ companyId: z.string().uuid(), format: z.literal('xrechnung-ubl').default('xrechnung-ubl') })
const bucket = 'issued-invoice-artifacts'

type Snapshot = { schemaVersion?: number; electronicInvoice?: CanonicalElectronicInvoice }

async function getIssuedInvoice(admin: SupabaseClient, companyId: string, invoiceId: string) {
  return admin.from('invoices')
    .select('id, company_id, issued_at, document_snapshot, subtotal, tax_amount, total')
    .eq('company_id', companyId).eq('id', invoiceId).maybeSingle()
}

async function createOrReadArtifact(admin: SupabaseClient, companyId: string, invoiceId: string) {
  const { data: invoice, error } = await getIssuedInvoice(admin, companyId, invoiceId)
  if (error) return { error: 'invoice_load_failed' as const, status: 503 }
  if (!invoice) return { error: 'invoice_not_found' as const, status: 404 }
  const snapshot = invoice.document_snapshot as Snapshot | null
  if (!invoice.issued_at || !snapshot) return { error: 'invoice_not_issued' as const, status: 409 }
  if (snapshot.schemaVersion !== 5 || !snapshot.electronicInvoice) return { error: 'electronic_snapshot_unavailable' as const, status: 409 }

  const sourceSnapshotSha256 = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
  const { data: existing, error: existingError } = await admin.from('issued_invoice_artifacts')
    .select('id, source_snapshot_sha256, storage_path, artifact_sha256')
    .eq('company_id', companyId).eq('invoice_id', invoiceId).eq('format', 'xrechnung-ubl').maybeSingle()
  if (existingError) return { error: existingError.code === '42P01' || existingError.code === 'PGRST205' ? 'migration_required' as const : 'artifact_lookup_failed' as const, status: 503 }
  if (existing) {
    if (existing.source_snapshot_sha256 !== sourceSnapshotSha256) return { error: 'artifact_snapshot_mismatch' as const, status: 409 }
    return { artifact: existing }
  }

  let generated
  try {
    generated = generateXRechnungUblArtifact({
      invoiceId,
      workspaceId: companyId,
      invoice: snapshot.electronicInvoice,
      existingTotals: { subtotal: invoice.subtotal, taxAmount: invoice.tax_amount, total: invoice.total },
    })
  } catch (error) {
    return { error: 'invoice_validation_failed' as const, status: 422 }
  }
  if (generated.xmlBytes.byteLength > 5 * 1024 * 1024) return { error: 'artifact_size_limit' as const, status: 413 }

  const path = `${companyId}/${invoiceId}/${generated.sha256}.xml`
  const { error: uploadError } = await admin.storage.from(bucket).upload(path, generated.xmlBytes, {
    contentType: 'application/xml', upsert: false,
  })
  if (uploadError) {
    const { data: storedObject } = await admin.storage.from(bucket).download(path)
    if (storedObject) {
      const storedHash = createHash('sha256').update(new Uint8Array(await storedObject.arrayBuffer())).digest('hex')
      if (storedHash !== generated.sha256) return { error: 'artifact_storage_conflict' as const, status: 409 }
    } else {
      const { data: raced } = await admin.from('issued_invoice_artifacts').select('id, source_snapshot_sha256, storage_path, artifact_sha256')
        .eq('company_id', companyId).eq('invoice_id', invoiceId).eq('format', 'xrechnung-ubl').maybeSingle()
      if (raced?.source_snapshot_sha256 === sourceSnapshotSha256) return { artifact: raced }
      return { error: 'artifact_storage_failed' as const, status: 503 }
    }
  }

  const { data: inserted, error: insertError } = await admin.from('issued_invoice_artifacts').insert({
    company_id: companyId,
    invoice_id: invoiceId,
    format: 'xrechnung-ubl',
    syntax: 'UBL-2.1',
    specification_version: XRECHNUNG_RELEASE,
    validation_rules_version: generated.validationRulesVersion,
    validation_report: generated.validation,
    source_snapshot_sha256: sourceSnapshotSha256,
    artifact_sha256: generated.sha256,
    size_bytes: generated.xmlBytes.byteLength,
    storage_path: path,
  }).select('id, source_snapshot_sha256, storage_path, artifact_sha256').single()
  if (insertError) {
    const { data: raced } = await admin.from('issued_invoice_artifacts').select('id, source_snapshot_sha256, storage_path, artifact_sha256')
      .eq('company_id', companyId).eq('invoice_id', invoiceId).eq('format', 'xrechnung-ubl').maybeSingle()
    if (raced?.source_snapshot_sha256 === sourceSnapshotSha256 && raced.artifact_sha256 === generated.sha256) return { artifact: raced }
    return { error: insertError.code === '23505' ? 'artifact_conflict' as const : 'artifact_save_failed' as const, status: 503 }
  }
  return { artifact: inserted }
}

async function signArtifact(admin: SupabaseClient, artifact: { storage_path: string; artifact_sha256: string }) {
  const { data, error } = await admin.storage.from(bucket).createSignedUrl(artifact.storage_path, 60, { download: `${artifact.artifact_sha256}.xml` })
  if (error) return null
  return data.signedUrl
}

export async function POST(request: Request, context: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await context.params
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(invoiceId).success || !parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  const access = await authorizeIncomingEInvoiceWorkspace(parsed.data.companyId)
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const result = await createOrReadArtifact(access.admin, parsed.data.companyId, invoiceId)
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status })
  const url = await signArtifact(access.admin, result.artifact)
  if (!url) return NextResponse.json({ error: 'artifact_access_failed' }, { status: 503 })
  return NextResponse.json({ artifactId: result.artifact.id, sha256: result.artifact.artifact_sha256, url, expiresIn: 60 }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET(request: Request, context: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await context.params
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!z.string().uuid().safeParse(invoiceId).success || !parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  const access = await authorizeIncomingEInvoiceWorkspace(parsed.data.companyId)
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const { data: artifact, error } = await access.admin.from('issued_invoice_artifacts')
    .select('id, storage_path, artifact_sha256, specification_version, validation_rules_version, validation_report, created_at')
    .eq('company_id', parsed.data.companyId).eq('invoice_id', invoiceId).eq('format', 'xrechnung-ubl').maybeSingle()
  if (error) return NextResponse.json({ error: error.code === '42P01' || error.code === 'PGRST205' ? 'migration_required' : 'artifact_load_failed' }, { status: 503 })
  if (!artifact) return NextResponse.json({ error: 'artifact_not_found' }, { status: 404 })
  const url = await signArtifact(access.admin, artifact)
  if (!url) return NextResponse.json({ error: 'artifact_access_failed' }, { status: 503 })
  return NextResponse.json({ artifactId: artifact.id, sha256: artifact.artifact_sha256, specificationVersion: artifact.specification_version, validationRulesVersion: artifact.validation_rules_version, validation: artifact.validation_report, url, expiresIn: 60 }, { headers: { 'Cache-Control': 'private, no-store' } })
}
