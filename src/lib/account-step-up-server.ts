import 'server-only'
import { createServerSupabaseClient } from './supabase-server'
import { hasRecentStepUp } from './account-step-up'

export async function verifyAccountStepUp(client: Awaited<ReturnType<typeof createServerSupabaseClient>>) {
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (userError || !user) return false
  const [{ data: claims, error: claimsError }, { data: factors, error: factorError }] = await Promise.all([
    client.auth.getClaims(), client.auth.mfa.listFactors(),
  ])
  if (claimsError || factorError || !claims?.claims || !factors) return false
  const verified = factors.all.some(factor => factor.status === 'verified')
  return hasRecentStepUp(claims.claims, user.id, verified)
}
