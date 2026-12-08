import { NextResponse } from 'next/server'
import { z } from 'zod'
import { cashBookWriteError } from '@/lib/cash-book-api-errors'
import { getCashBookRequestContext } from '@/lib/cash-book-server'
import { validateCashDenominationSnapshot } from '@/lib/cash-book-denominations'

export const runtime = 'nodejs'

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const schema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  countDate: z.string().refine(isCalendarDate),
  countedBalanceMinor: z.union([
    z.number().int().safe().nonnegative(),
    z.string().regex(/^\d+$/).max(16).refine((value) => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER)),
  ]),
  denominationSnapshot: z.unknown().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  discrepancyReason: z.string().trim().max(2000).optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(180),
})

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_reconciliation' }, { status: 400 })

  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const countedBalanceMinor = String(parsed.data.countedBalanceMinor)
  let denominationSnapshot: ReturnType<typeof validateCashDenominationSnapshot>['snapshot'] | null = null
  if (parsed.data.denominationSnapshot !== undefined && parsed.data.denominationSnapshot !== null) {
    try {
      const validated = validateCashDenominationSnapshot(parsed.data.denominationSnapshot, 'EUR')
      if (validated.countedBalanceMinor !== countedBalanceMinor) {
        return NextResponse.json({ error: 'invalid_denomination_total' }, { status: 400 })
      }
      denominationSnapshot = validated.snapshot
    } catch {
      return NextResponse.json({ error: 'invalid_denomination_snapshot' }, { status: 400 })
    }
  }

  const { data, error } = denominationSnapshot
    ? await context.supabase.rpc('cash_book_reconcile_denominations_v1', {
      p_company_id: parsed.data.workspaceId,
      p_register_id: parsed.data.registerId,
      p_count_date: parsed.data.countDate,
      p_counted_balance_minor: countedBalanceMinor,
      p_denomination_snapshot: denominationSnapshot,
      p_notes: parsed.data.notes ?? null,
      p_discrepancy_reason: parsed.data.discrepancyReason ?? null,
      p_idempotency_key: parsed.data.idempotencyKey,
    })
    : await context.supabase.rpc('cash_book_reconcile_v1', {
      p_company_id: parsed.data.workspaceId,
      p_register_id: parsed.data.registerId,
      p_count_date: parsed.data.countDate,
      p_counted_balance_minor: countedBalanceMinor,
      p_notes: parsed.data.notes ?? null,
      p_discrepancy_reason: parsed.data.discrepancyReason ?? null,
      p_idempotency_key: parsed.data.idempotencyKey,
    })
  if (error) {
    const failure = cashBookWriteError(error)
    return NextResponse.json(failure, { status: failure.status })
  }
  if (!data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ reconciliationId: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
