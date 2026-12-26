import type { createClient } from '@/lib/supabase-client'
import type { BulkValues } from './bulk-dialog'

// PostgREST can return success with fewer rows than requested under RLS.
export async function updateSelectedRows(client: ReturnType<typeof createClient>, companyId: string,
  table: 'incomes' | 'expenses', ids: string[], payload: BulkValues) {
  if (!ids.length) return []
  const { data, error } = await client.from(table).update(payload).eq('company_id', companyId)
    .in('id', ids).is('invoice_id', null).select('id')
  if (error) throw error
  return (data ?? []).map(row => String(row.id))
}
