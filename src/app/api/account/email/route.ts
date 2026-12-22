import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { getSiteUrl } from '@/lib/site-url'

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
  const { data: { session } } = await supabase.auth.getSession()
  // getUser validates the session with Auth before inspecting its signed AMR.
  let recent = false
  try {
    const claims = JSON.parse(Buffer.from(session?.access_token.split('.')[1] ?? '', 'base64url').toString())
    recent = claims.sub === user.id && Array.isArray(claims.amr) && claims.amr.some(
      (item: { method?: string; timestamp?: number }) =>
        ['password', 'oauth', 'totp'].includes(item.method ?? '')
        && typeof item.timestamp === 'number' && item.timestamp <= Date.now() / 1000
        && Date.now() / 1000 - item.timestamp < 300,
    )
  } catch { /* Missing authentication time requires a fresh sign-in. */ }
  if (!recent) return reply('reauth', 403)
  if (user.email?.toLowerCase() === parsed.data.email.toLowerCase()) return reply('invalid', 400)
  const callback = new URL('/auth/callback', getSiteUrl())
  callback.searchParams.set('next', '/profile')
  const { error: updateError } = await supabase.auth.updateUser(
    { email: parsed.data.email }, { emailRedirectTo: callback.toString() },
  )
  if (updateError) return reply(updateError.status === 429 ? 'rate' : 'failed', updateError.status === 429 ? 429 : 400)
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
