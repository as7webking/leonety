export const appPlans = ['free', 'starter', 'pro', 'business'] as const
export const paidAppPlans = ['starter', 'pro', 'business'] as const
export const billingProviders = ['stripe', 'paddle'] as const

export type AppPlan = typeof appPlans[number]
export type PaidAppPlan = typeof paidAppPlans[number]
export type BillingProvider = typeof billingProviders[number]

export interface PlanDefinition {
  plan: AppPlan
  monthlyPriceEur: number
  workspaceLimit: number | null
  standardAddonActivationLimit: number | null
  trialDays: number
  recommended?: boolean
}

export const planDefinitions: Record<AppPlan, PlanDefinition> = {
  free: {
    plan: 'free',
    monthlyPriceEur: 0,
    workspaceLimit: 1,
    standardAddonActivationLimit: 1,
    trialDays: 0,
  },
  starter: {
    plan: 'starter',
    monthlyPriceEur: 11.99,
    workspaceLimit: 2,
    standardAddonActivationLimit: 1,
    trialDays: 7,
  },
  pro: {
    plan: 'pro',
    monthlyPriceEur: 29.99,
    workspaceLimit: null,
    standardAddonActivationLimit: null,
    trialDays: 7,
    recommended: true,
  },
  business: {
    plan: 'business',
    monthlyPriceEur: 49.99,
    workspaceLimit: null,
    standardAddonActivationLimit: null,
    trialDays: 7,
  },
}

export function getStandardAddonActivationLimit(plan: AppPlan, subscriptionStatus?: string) {
  if (subscriptionStatus === 'trialing') return 2
  return planDefinitions[plan].standardAddonActivationLimit
}

export function isPaidAppPlan(value: unknown): value is PaidAppPlan {
  return typeof value === 'string' && paidAppPlans.includes(value as PaidAppPlan)
}

export function isBillingProvider(value: unknown): value is BillingProvider {
  return typeof value === 'string' && billingProviders.includes(value as BillingProvider)
}

export function getPlanRank(plan: AppPlan) {
  switch (plan) {
    case 'business':
      return 3
    case 'pro':
      return 2
    case 'starter':
      return 1
    default:
      return 0
  }
}

export function compareSubscriptionEntitlement(
  left: { plan: AppPlan; status: string; current_period_end: string | null },
  right: { plan: AppPlan; status: string; current_period_end: string | null },
) {
  const planRank = getPlanRank(right.plan) - getPlanRank(left.plan)
  if (planRank !== 0) return planRank

  const leftLimit = getStandardAddonActivationLimit(left.plan, left.status)
  const rightLimit = getStandardAddonActivationLimit(right.plan, right.status)
  if (leftLimit !== rightLimit) {
    if (leftLimit === null) return -1
    if (rightLimit === null) return 1
    return rightLimit - leftLimit
  }

  if (left.current_period_end === right.current_period_end) return 0
  if (left.current_period_end === null) return -1
  if (right.current_period_end === null) return 1
  const endOrder = new Date(right.current_period_end).getTime() - new Date(left.current_period_end).getTime()
  return Number.isNaN(endOrder) ? 0 : endOrder
}
