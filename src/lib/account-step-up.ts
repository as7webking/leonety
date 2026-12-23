export interface StepUpClaims {
  sub?: string
  aal?: string
  amr?: Array<string | { method?: string; timestamp?: number }>
}

// Only call with claims verified by Supabase Auth, never with a decoded JWT alone.
export function hasRecentStepUp(claims: StepUpClaims, userId: string, hasVerifiedFactor: boolean, now = Date.now() / 1000) {
  if (claims.sub !== userId || !Array.isArray(claims.amr)) return false
  if (hasVerifiedFactor && claims.aal !== 'aal2') return false
  const methods = hasVerifiedFactor ? ['totp'] : ['password', 'oauth', 'totp']
  return claims.amr.some(entry => typeof entry === 'object' && entry !== null && typeof entry.method === 'string' && methods.includes(entry.method)
    && typeof entry.timestamp === 'number' && entry.timestamp <= now && now - entry.timestamp < 300)
}
