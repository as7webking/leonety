import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCashBookRequestContext } from '@/lib/cash-book-server'

export const runtime = 'nodejs'

const createSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(''),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/),
})
const updateSchema = createSchema.extend({ registerId: z.string().uuid() })
const activeSchema = z.object({
  workspaceId: z.string().uuid(),
  registerId: z.string().uuid(),
  active: z.boolean(),
})

export async function POST(request: Request) {
  const parsed = createSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_register' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { data, error } = await context.supabase.rpc('cash_book_create_register_details_v1', {
    p_company_id: parsed.data.workspaceId,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_currency: parsed.data.currency.toUpperCase(),
  })
  if (error || !data) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ registerId: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function PUT(request: Request) {
  const parsed = updateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_register' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { error } = await context.supabase.rpc('cash_book_update_register_v1', {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_currency: parsed.data.currency.toUpperCase(),
  })
  if (error) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function PATCH(request: Request) {
  const parsed = activeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_register' }, { status: 400 })
  const context = await getCashBookRequestContext(parsed.data.workspaceId, true, true)
  if ('error' in context) return NextResponse.json({ error: context.error }, { status: context.status })

  const { error } = await context.supabase.rpc('cash_book_set_register_active_v1', {
    p_company_id: parsed.data.workspaceId,
    p_register_id: parsed.data.registerId,
    p_active: parsed.data.active,
  })
  if (error) return NextResponse.json({ error: 'cash_book_write_unavailable' }, { status: 503 })
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
