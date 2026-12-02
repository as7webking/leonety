import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import {
  CASH_BOOK_RECEIPT_BUCKET,
  CASH_BOOK_RECEIPT_MAX_BYTES,
  detectCashBookReceiptMime,
  isCashBookReceiptMigrationError,
  sanitizeCashBookReceiptFilename,
} from '@/lib/cash-book-receipts'

export const runtime = 'nodejs'

const MAX_MULTIPART_BYTES = CASH_BOOK_RECEIPT_MAX_BYTES + 64 * 1024

export async function POST(request: Request) {
  const contentLength = request.headers.get('content-length')
  const declaredLength = contentLength === null ? null : Number(contentLength)
  if (declaredLength === null || !Number.isFinite(declaredLength) || declaredLength <= 0 || declaredLength > MAX_MULTIPART_BYTES) {
    return NextResponse.json({ error: 'receipt_too_large' }, { status: 413 })
  }
  const form = await request.formData().catch(() => null)
  const fields = z.object({
    workspaceId: z.string().uuid(),
    registerId: z.string().uuid(),
    entryId: z.string().uuid(),
    idempotencyKey: z.string().trim().min(1).max(180),
  }).safeParse({
    workspaceId: form?.get('workspaceId'),
    registerId: form?.get('registerId'),
    entryId: form?.get('entryId'),
    idempotencyKey: form?.get('idempotencyKey'),
  })
  const file = form?.get('file')
  if (!fields.success || !(file instanceof File)) return NextResponse.json({ error: 'invalid_receipt' }, { status: 400 })
  if (file.size < 1 || file.size > CASH_BOOK_RECEIPT_MAX_BYTES) return NextResponse.json({ error: 'receipt_too_large' }, { status: 413 })

  const context = await getCashBookRequestContext(fields.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data: entry, error: entryError } = await context.supabase.from('cash_book_entries')
    .select('id').eq('company_id', fields.data.workspaceId)
    .eq('register_id', fields.data.registerId).eq('id', fields.data.entryId).maybeSingle()
  if (entryError) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
  if (!entry) return NextResponse.json({ error: 'cash_book_entry_not_found' }, { status: 404 })

  const bytes = new Uint8Array(await file.arrayBuffer())
  const contentType = detectCashBookReceiptMime(bytes)
  if (!contentType || (file.type && file.type !== 'application/octet-stream' && file.type !== contentType)) {
    return NextResponse.json({ error: 'receipt_type_unsupported' }, { status: 415 })
  }
  const filename = sanitizeCashBookReceiptFilename(file.name)
  const storagePath = `${fields.data.workspaceId}/cash-book/${fields.data.registerId}/${fields.data.entryId}/${crypto.randomUUID()}-${filename}`
  const admin = createSupabaseAdminClient()
  const storage = admin.storage.from(CASH_BOOK_RECEIPT_BUCKET)
  const { error: uploadError } = await storage.upload(storagePath, file, { contentType, upsert: false })
  if (uploadError) return NextResponse.json({ error: 'receipt_upload_failed' }, { status: 503 })

  const { data, error } = await context.supabase.rpc('cash_book_attach_receipt_v1', {
    p_company_id: fields.data.workspaceId,
    p_register_id: fields.data.registerId,
    p_entry_id: fields.data.entryId,
    p_storage_path: storagePath,
    p_original_filename: filename,
    p_content_type: contentType,
    p_size_bytes: file.size,
    p_idempotency_key: fields.data.idempotencyKey,
  })
  const result = Array.isArray(data) ? data[0] : null
  if (error || !result?.receipt_id || !result?.storage_path) {
    await storage.remove([storagePath])
    if (error?.code === '23505') return NextResponse.json({ error: 'cash_book_conflict' }, { status: 409 })
    return NextResponse.json({ error: isCashBookReceiptMigrationError(error) ? 'receipt_migration_required' : 'receipt_save_failed' }, { status: 503 })
  }
  if (result.storage_path !== storagePath) await storage.remove([storagePath])
  return NextResponse.json({ receiptId: result.receipt_id }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
