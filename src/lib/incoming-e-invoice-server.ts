import 'server-only'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'

export async function authorizeIncomingEInvoiceWorkspace(companyId: string) {
  const supabase = await createServerSupabaseClient()
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError || !auth.user) return { error: 'not_authenticated' as const, status: 401 as const }
  const admin = createSupabaseAdminClient()
  const { data: company, error } = await admin.from('companies').select('id').eq('id', companyId).eq('owner_id', auth.user.id).maybeSingle()
  if (error) return { error: 'workspace_check_failed' as const, status: 503 as const }
  if (!company) return { error: 'workspace_access_denied' as const, status: 403 as const }
  return { admin, user: auth.user }
}
