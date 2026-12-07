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

const transferSchema = z.object({
  workspaceId: z.string().uuid(),
  sourceRegisterId: z.string().uuid(),
  destinationRegisterId: z.string().uuid(),
  date: z.string().refine(isCalendarDate),
  amountMinor: z.number().int().safe().positive(),
  description: z.string().trim().min(1).max(2000),
  receiptReference: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(1).max(180),
  reversalOfTransferId: z.string().uuid().optional().nullable(),
  correctionReason: z.string().trim().min(1).max(2000).optional().nullable(),
}).superRefine((value, context) => {
  if (value.sourceRegisterId === value.destinationRegisterId) {
    context.addIssue({ code: 'custom', path: ['destinationRegisterId'], message: 'same_register' })
  }
  if (value.reversalOfTransferId && !value.correctionReason?.trim()) {
    context.addIssue({ code: 'custom', path: ['correctionReason'], message: 'reason_required' })
  }
  if (!value.reversalOfTransferId && value.correctionReason) {
    context.addIssue({ code: 'custom', path: ['correctionReason'], message: 'unexpected_reason' })
  }
})

export async function POST(request: Request) {
  const parsed = transferSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_transfer' }, { status: 400 })
  const input = parsed.data
  const context = await getCashBookRequestContext(input.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data, error } = await context.supabase.rpc('cash_book_transfer_between_registers_v1', {
    p_company_id: input.workspaceId,
    p_source_register_id: input.sourceRegisterId,
    p_destination_register_id: input.destinationRegisterId,
    p_transfer_date: input.date,
    p_amount_minor: input.amountMinor,
    p_description: input.description,
    p_receipt_reference: input.receiptReference,
    p_idempotency_key: input.idempotencyKey,
    p_reversal_of_transfer_id: input.reversalOfTransferId ?? null,
    p_correction_reason: input.correctionReason ?? null,
  })
  if (error) {
    const failure = cashBookWriteError(error)
    return NextResponse.json(failure, { status: failure.status })
  }
  if (!data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ transferId: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}
