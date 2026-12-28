import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'
import { cashBookWriteError } from '@/lib/cash-book-api-errors'

export const runtime = 'nodejs'

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const base = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  originalEntryId: z.string().uuid(),
  date: z.string().refine(isCalendarDate),

  reason: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(180),
})

const correctionSchema = z.union([
  base.extend({ reverseOnly: z.literal(true) }).strict(),
  base.extend({
    reverseOnly: z.literal(false).optional(),
    replacementKind: z.enum(['income', 'expense']),
    replacementAmountMinor: z.number().int().safe().positive(),
    replacementDescription: z.string().trim().min(1).max(2000),
    receiptNumber: z.string().trim().min(1).max(120).optional().nullable(),
    receiptReference: z.string().max(500).optional().nullable(),
  }),
])

export async function POST(request: Request) {
  const parsed = correctionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_correction' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const args = {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_original_entry_id: parsed.data.originalEntryId,
    p_correction_date: parsed.data.date,
    p_correction_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  }
  const { data, error } = parsed.data.reverseOnly
    ? await context.supabase.rpc('cash_book_reverse_entry_v1', args)
    : await context.supabase.rpc('cash_book_correct_entry_v2', {
        ...args,
        p_replacement_kind: parsed.data.replacementKind,
        p_replacement_amount_minor: parsed.data.replacementAmountMinor,
        p_replacement_description: parsed.data.replacementDescription,
        p_receipt_number: parsed.data.receiptNumber ?? null,
        p_receipt_reference: parsed.data.receiptReference ?? null,
      })
  if (error) {
    const failure = cashBookWriteError(error)
    return NextResponse.json(failure, { status: failure.status })
  }
  if (!data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ correction: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
