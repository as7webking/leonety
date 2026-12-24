import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

const scope = z.object({ workspaceId: z.string().uuid(), invoiceId: z.string().uuid() })
const posting = scope.extend({
  paymentId: z.string().uuid(), registerId: z.string().uuid(),
  amount: z.number().positive(), currency: z.string().length(3),
  date: z.string().date(), confirmed: z.literal(true),
}).strict()

export async function GET(request: Request) {
  const query = scope.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!query.success) return new Response(null, { status: 400 })
  const { workspaceId, invoiceId } = query.data
  const context = await getCashBookRequestContext(workspaceId, true, true)
  if ('error' in context) return new Response(null, { status: context.status })
  const { supabase } = context
  const payments = await supabase.from('invoice_payments').select('id, amount, currency, paid_at')
    .eq('company_id', workspaceId).eq('invoice_id', invoiceId).eq('method', 'cash').gt('amount', 0).order('id')
  if (payments.error) return new Response(null, { status: 503 })
  if (!payments.data.length) return Response.json({ payments: [], registers: [] })

  const [registers, links] = await Promise.all([
    supabase.from('cash_book_registers').select('id, name, currency, active')
      .eq('company_id', workspaceId).order('name'),
    supabase.from('cash_book_invoice_payments').select('payment_id, register_id, entry_id')
      .eq('company_id', workspaceId).eq('invoice_id', invoiceId),
  ])
  if (registers.error || links.error) return new Response(null, { status: 503 })
  return Response.json({
    registers: registers.data,
    payments: payments.data.map(payment => ({
      ...payment, link: links.data.find(link => link.payment_id === payment.id),
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
  const input = posting.safeParse(await request.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const p = input.data
  const context = await getCashBookRequestContext(p.workspaceId, true, true)
  if ('error' in context) return new Response(null, { status: context.status })
  const { data, error } = await context.supabase.rpc('cash_book_link_payment_v1', {
    p_company_id: p.workspaceId, p_invoice_id: p.invoiceId, p_payment_id: p.paymentId,
    p_register_id: p.registerId, p_amount: p.amount, p_currency: p.currency,
    p_date: p.date, p_confirmed: p.confirmed,
  })
  if (error || !data) return new Response(null, { status: 409 })
  return Response.json({ entryId: data })
}
