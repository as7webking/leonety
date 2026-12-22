import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import { deliverSecurityEmail } from '@/lib/account-security-delivery'
import { securityEvents, type SecurityEvent } from '@/lib/account-security-notifications'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const a = Buffer.from(supplied), b = Buffer.from(secret ?? '')
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.rpc('claim_account_security_notifications')
  if (error) return NextResponse.json({ error: 'queue_unavailable' }, { status: 503 })
  let delivered = 0
  for (const row of data ?? []) {
    let providerId: string | null = null
    try {
      if (securityEvents.includes(row.event as SecurityEvent)) {
        providerId = await deliverSecurityEmail({ id: row.id, recipient: row.recipient, event: row.event as SecurityEvent, locale: row.locale })
      }
    } catch { /* Retry without logging addresses or provider payloads. */ }
    const update = providerId
      ? { delivered_at: new Date().toISOString(), provider_id: providerId, lease_until: null }
      : { lease_until: null, next_attempt_at: new Date(Date.now() + 15 * 60_000).toISOString() }
    const { error: saveError } = await admin.from('account_security_notifications').update(update).eq('id', row.id).eq('attempts', row.attempts)
    if (providerId && !saveError) delivered++
  }
  return NextResponse.json({ claimed: data?.length ?? 0, delivered })
}
