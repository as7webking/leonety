import { NextResponse } from 'next/server'
import { z } from 'zod'
import { cashBookWriteError } from '@/lib/cash-book-api-errors'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

export const runtime = 'nodejs'

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const schema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  reconciliationId: z.string().uuid(),
  adjustmentDate: z.string().refine(isCalendarDate),
  description: z.string().trim().min(1).max(2000),
  reason: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(180),
})

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_reconciliation_adjustment' }, { status: 400 })

  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data, error } = await context.supabase.rpc('cash_book_adjust_reconciliation_v1', {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_reconciliation_id: parsed.data.reconciliationId,
    p_adjustment_date: parsed.data.adjustmentDate,
    p_description: parsed.data.description,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  })
  if (error) {
    const failure = cashBookWriteError(error)
    return NextResponse.json(failure, { status: failure.status })
  }
  const adjustment = Array.isArray(data) ? data[0] : null
  if (!adjustment?.adjustment_id || !adjustment?.ledger_entry_id) {
    return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  }
  return NextResponse.json(adjustment, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
