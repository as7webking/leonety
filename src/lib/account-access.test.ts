import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getStandardAddonActivationLimit, planDefinitions } from './billing/plans.ts'

test('uses the audited workspace limits for every plan', () => {
  assert.equal(planDefinitions.free.workspaceLimit, 1)
  assert.equal(planDefinitions.starter.workspaceLimit, 2)
  assert.equal(planDefinitions.pro.workspaceLimit, null)
  assert.equal(planDefinitions.business.workspaceLimit, null)
})

test('keeps the existing seven-day paid trial configuration', () => {
  assert.equal(planDefinitions.free.trialDays, 0)
  assert.equal(planDefinitions.starter.trialDays, 7)
  assert.equal(planDefinitions.pro.trialDays, 7)
  assert.equal(planDefinitions.business.trialDays, 7)
})

test('standard addon quota follows authoritative account plan and trialing status', () => {
  assert.equal(getStandardAddonActivationLimit('free', 'free'), 1)
  assert.equal(getStandardAddonActivationLimit('starter', 'active'), 1)
  assert.equal(getStandardAddonActivationLimit('starter', 'trialing'), 2)
  assert.equal(getStandardAddonActivationLimit('pro', 'trialing'), 2)
  assert.equal(getStandardAddonActivationLimit('pro', 'active'), null)
  assert.equal(getStandardAddonActivationLimit('business', 'active'), null)
})
