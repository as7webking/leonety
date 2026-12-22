import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'

export const runtime = 'nodejs'

export async function GET() {
  const client = await createServerSupabaseClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data, error: loadError } = await createSupabaseAdminClient().from('account_security_notifications')
    .select('id,event,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(50)
  if (loadError) return NextResponse.json({ error: 'unavailable' }, { status: 503 })
  return NextResponse.json({ notifications: data }, { headers: { 'Cache-Control': 'private, no-store' } })
}
