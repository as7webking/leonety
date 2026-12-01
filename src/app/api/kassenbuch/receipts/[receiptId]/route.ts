import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import { CASH_BOOK_RECEIPT_BUCKET } from '@/lib/cash-book-receipts'

export const runtime = 'nodejs'

export async function GET(request: Request, route: { params: Promise<{ receiptId: string }> }) {
  const { receiptId } = await route.params
  const parsed = z.object({ workspaceId: z.string().uuid(), download: z.enum(['0', '1']).optional() })
    .safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!z.string().uuid().safeParse(receiptId).success || !parsed.success) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  }
  const context = await getCashBookRequestContext(parsed.data.workspaceId, false)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })
  const { data: receipt, error } = await context.supabase.from('cash_book_receipt_attachments')
    .select('storage_path, original_filename')
    .eq('company_id', parsed.data.workspaceId).eq('id', receiptId).maybeSingle()
  if (error || !receipt) return NextResponse.json({ error: 'receipt_not_found' }, { status: error ? 503 : 404 })

  const { data, error: signedError } = await createSupabaseAdminClient().storage.from(CASH_BOOK_RECEIPT_BUCKET)
    .createSignedUrl(receipt.storage_path, 60, { download: parsed.data.download === '1' ? receipt.original_filename : false })
  if (signedError || !data?.signedUrl) return NextResponse.json({ error: 'receipt_unavailable' }, { status: 503 })
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { 'Cache-Control': 'private, no-store' } })
}
