import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

export const runtime = 'nodejs'

type RegisterBalanceRecord = {
  register_id: string
  opening_date: string | null
  closing_balance_minor: string
  has_entries: boolean
}

const querySchema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid().optional(),
})

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })

  const context = await getCashBookRequestContext(parsed.data.workspaceId)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data: registers, error: registerError } = await context.supabase
    .from('cash_book_registers')
    .select('id, company_id, name, description, currency, active, created_at, created_by, closed_through_date, period_closed_at, period_closed_by')
    .eq('company_id', parsed.data.workspaceId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (registerError) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })

  const { data: balances, error: balanceError } = await context.supabase.rpc('cash_book_get_register_balances_v1', {
    p_company_id: parsed.data.workspaceId,
  })
  if (balanceError) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
  const balanceRows = (balances ?? []) as RegisterBalanceRecord[]
  const balanceByRegister = new Map(balanceRows.map((balance) => [balance.register_id, balance]))
  const registerSummaries = (registers ?? []).map((register) => ({
    ...register,
    ...(balanceByRegister.get(register.id) ?? {
      opening_date: null,
      closing_balance_minor: '0',
      has_entries: false,
    }),
  }))

  let entries: Record<string, unknown>[] = []
  if (parsed.data.registerId) {
    const register = registerSummaries.find((item) => item.id === parsed.data.registerId)
    if (!register) return NextResponse.json({ error: 'register_not_found' }, { status: 404 })
    const { data, error } = await context.supabase
      .from('cash_book_entries')
      .select('id, company_id, register_id, entry_kind, entry_date, amount_minor, description, receipt_number, receipt_reference, created_at, created_by, idempotency_key, opening_confirmed, reverses_entry_id, correction_reason')
      .eq('company_id', parsed.data.workspaceId)
      .eq('register_id', parsed.data.registerId)
      .order('entry_date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    if (error) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
    if ((data ?? []).some((entry) => {
      try {
        const amount = BigInt(entry.amount_minor)
        return amount < BigInt(0) || amount > BigInt(Number.MAX_SAFE_INTEGER)
      } catch {
        return true
      }
    })) return NextResponse.json({ error: 'cash_book_amount_out_of_range' }, { status: 503 })
    entries = data ?? []
  }

  return NextResponse.json({
    workspaceId: parsed.data.workspaceId,
    workspaceName: context.company.name,
    enabled: context.activation?.enabled === true,
    registers: registerSummaries,
    entries,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
