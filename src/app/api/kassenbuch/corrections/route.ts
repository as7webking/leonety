import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

export const runtime = 'nodejs'

const correctionSchema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  originalEntryId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  replacementKind: z.enum(['income', 'expense']),
  replacementAmountMinor: z.number().int().safe().positive(),
  replacementDescription: z.string().trim().min(1).max(2000),
  receiptReference: z.string().max(500).optional().nullable(),
  reason: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(180),
})

export async function POST(request: Request) {
  const parsed = correctionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_correction' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data, error } = await context.supabase.rpc('cash_book_correct_entry_v1', {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_original_entry_id: parsed.data.originalEntryId,
    p_correction_date: parsed.data.date,
    p_replacement_kind: parsed.data.replacementKind,
    p_replacement_amount_minor: parsed.data.replacementAmountMinor,
    p_replacement_description: parsed.data.replacementDescription,
    p_receipt_reference: parsed.data.receiptReference ?? null,
    p_correction_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  })
  if (error || !data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ correction: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
