import { NextResponse } from 'next/server'
import { z } from 'zod'
import { cashBookSettingsFromRow, defaultCashBookSettings } from '@/lib/cash-book-settings'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

export const runtime = 'nodejs'

const querySchema = z.object({ workspaceId: z.string().uuid() })
const saveSchema = z.object({
  workspaceId: z.string().uuid(),
  defaultRegisterId: z.string().uuid().nullable(),
  defaultReportingPeriod: z.enum(['current_month', 'previous_month', 'current_year', 'all_dates']),
  receiptNumberPrefix: z.string().trim().regex(/^[A-Za-z0-9._-]{1,24}$/),
  receiptNumberWidth: z.number().int().min(1).max(12),
  printDensity: z.enum(['standard', 'compact']),
  csvFormat: z.enum(['standard', 'german']),
  reconciliationInput: z.enum(['manual', 'denominations']),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
}).strict()
const responseHeaders = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: responseHeaders })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, false)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status, headers: responseHeaders })

  const { data, error } = await context.supabase.from('cash_book_settings')
    .select('company_id, default_register_id, default_reporting_period, receipt_number_prefix, receipt_number_width, print_density, csv_format, reconciliation_input, fiscal_year_start_month')
    .eq('company_id', parsed.data.workspaceId).maybeSingle()
  if (error) return NextResponse.json({ error: 'cash_book_settings_unavailable' }, { status: 503, headers: responseHeaders })
  const settings = data ? cashBookSettingsFromRow(data) : { ...defaultCashBookSettings }
  return NextResponse.json({ settings, canEdit: context.operational, addonEnabled: context.activation?.enabled === true }, { headers: responseHeaders })
}

export async function PATCH(request: Request) {
  const parsed = saveSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_settings' }, { status: 400, headers: responseHeaders })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status, headers: responseHeaders })

  const settings = parsed.data
  const { data, error } = await context.supabase.rpc('cash_book_save_settings_v1', {
    p_company_id: settings.workspaceId,
    p_default_register_id: settings.defaultRegisterId,
    p_default_reporting_period: settings.defaultReportingPeriod,
    p_receipt_number_prefix: settings.receiptNumberPrefix,
    p_receipt_number_width: settings.receiptNumberWidth,
    p_print_density: settings.printDensity,
    p_csv_format: settings.csvFormat,
    p_reconciliation_input: settings.reconciliationInput,
    p_fiscal_year_start_month: settings.fiscalYearStartMonth,
  })
  if (error || !data || typeof data !== 'object') {
    return NextResponse.json({ error: 'cash_book_settings_save_failed' }, { status: 503, headers: responseHeaders })
  }
  return NextResponse.json({ settings: cashBookSettingsFromRow(data as Record<string, unknown>), canEdit: true, addonEnabled: true }, { headers: responseHeaders })
}
