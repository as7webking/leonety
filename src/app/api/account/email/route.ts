import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { getSiteUrl } from '@/lib/site-url'
import { verifyAccountStepUp } from '@/lib/account-step-up-server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'

export const runtime = 'nodejs'
const schema = z.object({ email: z.string().trim().email().max(254) })
const reply = (error: string, status: number) => NextResponse.json({ error }, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})

export async function POST(request: Request) {
  // Same-origin JSON only; never accept a redirect or user ID from the caller.
  if (request.headers.get('origin') !== new URL(request.url).origin
    || !request.headers.get('content-type')?.startsWith('application/json')) return reply('denied', 403)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply('invalid', 400)
  const supabase = await createServerSupabaseClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return reply('denied', 401)
  if (!await verifyAccountStepUp(supabase)) return reply('reauth', 403)
  const { data: allowed, error: limitError } = await createSupabaseAdminClient()
    .rpc('consume_account_security_limit', { uid: user.id, operation: 'email_change' })
  if (limitError) return reply('unavailable', 503)
  if (!allowed) return reply('rate', 429)
  if (user.email?.toLowerCase() === parsed.data.email.toLowerCase()) return reply('invalid', 400)
  const callback = new URL('/auth/callback', getSiteUrl())
  callback.searchParams.set('next', '/profile')
  const { error: updateError } = await supabase.auth.updateUser(
    { email: parsed.data.email }, { emailRedirectTo: callback.toString() },
  )
  if (updateError) return reply(updateError.status === 429 ? 'rate' : 'failed', updateError.status === 429 ? 429 : 400)
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
