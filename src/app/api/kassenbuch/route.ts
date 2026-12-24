import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'
import { readAllPages } from '@/lib/read-all-pages'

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
  let reconciliations: Record<string, unknown>[] = []
  let reconciliationAdjustments: Record<string, unknown>[] = []
  let periodClosures: Record<string, unknown>[] = []
  let receiptAttachments: Record<string, unknown>[] = []
  let receiptDetailsAvailable = true
  let transfers: Record<string, unknown>[] = []
  let transfersAvailable = true
  let controlsAvailable = true
  let denominationCountingAvailable = false
  let receiptAttachmentsAvailable = true
  if (parsed.data.registerId) {
    const register = registerSummaries.find((item) => item.id === parsed.data.registerId)
    if (!register) return NextResponse.json({ error: 'register_not_found' }, { status: 404 })
    type EntryReadResult = {
      data: (Record<string, unknown> & { amount_minor: string | number })[] | null
      error: { code?: string; message?: string } | null
    }
    const readEntryPages = (withTransferId: boolean) => readAllPages<Record<string, unknown> & { amount_minor: string | number }>(
      (from, to) => {
        const columns = 'id, company_id, register_id, entry_kind, entry_date, amount_minor, description, receipt_number, receipt_reference, created_at, created_by, idempotency_key, opening_confirmed, reverses_entry_id, correction_reason'
        const query = context.supabase.from('cash_book_entries')
          .select(withTransferId ? `${columns}, transfer_id` : columns)
          .eq('company_id', parsed.data.workspaceId)
          .eq('register_id', parsed.data.registerId)
          .order('entry_date', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
        return query as unknown as PromiseLike<EntryReadResult>
      },
    )
    let entryResult = await readEntryPages(true)
    if (entryResult.error?.code === '42703' && entryResult.error.message?.includes('transfer_id')) {
      transfersAvailable = false
      entryResult = await readEntryPages(false)
    }
    const { data, error } = entryResult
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
    if (entries.length) {
      const links = await readAllPages<{ entry_id: string; invoice_id: string }>((from, to) =>
        context.supabase.from('cash_book_invoice_payments').select('entry_id, invoice_id')
          .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
          .order('entry_id').range(from, to))
      // Older installations can still read the ledger before the optional migration.
      if (!links.error) {
        const invoices = new Map(links.data?.map(link => [link.entry_id, link.invoice_id]))
        entries = entries.map(entry => ({ ...entry, invoice_id: invoices.get(String(entry.id)) }))
      }
    }

    const [reconciliationResult, adjustmentResult, closureResult, receiptResult, receiptDetailsResult, transferResult] = await Promise.all([
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_reconciliations')
        .select('id, company_id, register_id, count_date, counted_at, expected_balance_minor, counted_balance_minor, discrepancy_minor, notes, discrepancy_reason, created_by, idempotency_key, denomination_snapshot')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('count_date', { ascending: false }).order('counted_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_reconciliation_adjustments')
        .select('id, company_id, register_id, reconciliation_id, ledger_entry_id, adjustment_date, entry_kind, amount_minor, description, reason, created_at, created_by, idempotency_key')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_period_closures')
        .select('id, company_id, register_id, period_type, period_start, period_end, opening_balance_minor, income_total_minor, expense_total_minor, transfer_in_total_minor, transfer_out_total_minor, closing_balance_minor, reconciliation_id, reconciliation_status, closed_at, closed_by, idempotency_key')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('period_start', { ascending: false }).order('closed_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_receipt_attachments')
        .select('id, company_id, register_id, entry_id, original_filename, content_type, size_bytes, uploaded_at, uploaded_by')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('uploaded_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_receipt_details')
        .select('receipt_id, company_id, register_id, entry_id, receipt_date, external_receipt_number, receipt_description, supersedes_receipt_id, change_reason, created_at, created_by')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('receipt_date', { ascending: false }).order('created_at', { ascending: false }).order('receipt_id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
      readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_transfers')
        .select('id, company_id, source_register_id, destination_register_id, transfer_date, amount_minor, description, receipt_reference, created_at, created_by, idempotency_key, outgoing_entry_id, incoming_entry_id, reversal_of_transfer_id, correction_reason')
        .eq('company_id', parsed.data.workspaceId)
        .or(`source_register_id.eq.${parsed.data.registerId},destination_register_id.eq.${parsed.data.registerId}`)
        .order('transfer_date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>),
    ])
    const migrationMissing = (error: { code?: string } | null) => error?.code === '42P01' || error?.code === 'PGRST205'
    const denominationColumnMissing = reconciliationResult.error?.code === '42703'
      && /denomination_snapshot/.test(reconciliationResult.error.message ?? '')
    let reconciliationData: Record<string, unknown>[] | null = reconciliationResult.data as Record<string, unknown>[] | null
    let reconciliationError = reconciliationResult.error
    if (denominationColumnMissing) {
      const legacyReconciliationResult = await readAllPages<Record<string, unknown>>((from, to) => context.supabase.from('cash_book_reconciliations')
        .select('id, company_id, register_id, count_date, counted_at, expected_balance_minor, counted_balance_minor, discrepancy_minor, notes, discrepancy_reason, created_by, idempotency_key')
        .eq('company_id', parsed.data.workspaceId).eq('register_id', parsed.data.registerId)
        .order('count_date', { ascending: false }).order('counted_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { code?: string; message?: string } | null }>)
      reconciliationData = legacyReconciliationResult.data as Record<string, unknown>[] | null
      reconciliationError = legacyReconciliationResult.error
    } else if (!reconciliationError) denominationCountingAvailable = true
    const transferClosureColumnsMissing = closureResult.error?.code === '42703'
      && /transfer_(in|out)_total_minor/.test(closureResult.error.message ?? '')
    if (migrationMissing(reconciliationError) || migrationMissing(adjustmentResult.error)
      || migrationMissing(closureResult.error) || transferClosureColumnsMissing) {
      controlsAvailable = false
    } else if (reconciliationError || adjustmentResult.error || closureResult.error) {
      return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
    } else {
      reconciliations = reconciliationData ?? []
      reconciliationAdjustments = adjustmentResult.data ?? []
      periodClosures = closureResult.data ?? []
    }
    if (migrationMissing(receiptResult.error)) receiptAttachmentsAvailable = false
    else if (receiptResult.error) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
    else if (migrationMissing(receiptDetailsResult.error)) {
      receiptAttachments = receiptResult.data ?? []
      receiptDetailsAvailable = false
      receiptAttachmentsAvailable = false
    } else if (receiptDetailsResult.error) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
    else {
      const detailsByReceipt = new Map((receiptDetailsResult.data ?? []).map((detail) => [detail.receipt_id, detail]))
      receiptAttachments = (receiptResult.data ?? []).map((attachment) => ({
        ...attachment,
        ...(detailsByReceipt.get(attachment.id) ?? {
          receipt_date: null, external_receipt_number: null, receipt_description: null,
          supersedes_receipt_id: null, change_reason: null,
        }),
      }))
    }
    if (transferResult.error?.code === '42P01' || transferResult.error?.code === 'PGRST205') transfersAvailable = false
    else if (transferResult.error) return NextResponse.json({ error: 'cash_book_read_failed' }, { status: 503 })
    else transfers = transferResult.data ?? []
  }

  return NextResponse.json({
    workspaceId: parsed.data.workspaceId,
    workspaceName: context.company.name,
    enabled: context.activation?.enabled === true,
    operational: context.operational,
    controlsAvailable,
    denominationCountingAvailable,
    registers: registerSummaries,
    entries,
    reconciliations,
    reconciliationAdjustments,
    periodClosures,
    receiptAttachments,
    receiptAttachmentsAvailable,
    receiptDetailsAvailable,
    transfers,
    transfersAvailable,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
