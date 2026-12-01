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

const entrySchema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  kind: z.enum(['opening', 'income', 'expense']),
  date: z.string().refine(isCalendarDate),
  amountMinor: z.number().int().safe().nonnegative(),
  description: z.string().trim().min(1).max(2000),
  receiptNumber: z.string().trim().min(1).max(120).optional().nullable(),
  receiptReference: z.string().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(200),
  openingConfirmed: z.boolean().optional(),
})

export async function POST(request: Request) {
  const parsed = entrySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_entry' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data, error } = await context.supabase.rpc('cash_book_post_entry_v2', {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_entry_kind: parsed.data.kind,
    p_entry_date: parsed.data.date,
    p_amount_minor: parsed.data.amountMinor,
    p_description: parsed.data.description,
    p_receipt_number: parsed.data.receiptNumber ?? null,
    p_receipt_reference: parsed.data.receiptReference ?? null,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_opening_confirmed: parsed.data.kind === 'opening' && parsed.data.openingConfirmed === true,
  })
  if (error) {
    const failure = cashBookWriteError(error)
    return NextResponse.json(failure, { status: failure.status })
  }
  if (!data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ entryId: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
