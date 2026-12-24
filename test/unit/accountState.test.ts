import { describe, expect, it } from 'vitest'
import { getStripeAccountState } from '../../src/runtime/server/account-state'
import type { StripeAccountLike } from '../../src/runtime/types'

const SOON = 1_800_000_000

function v1({ requirements, ...account }: Record<string, unknown> = {}) {
  return {
    id: 'acct_1',
    object: 'account',
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: { card_payments: 'active', transfers: 'active' },
    requirements: { disabled_reason: null, past_due: [], currently_due: [], current_deadline: null, ...requirements as object },
    ...account,
  } as unknown as StripeAccountLike
}

function v2({ card, transfers, entries, ...account }: Record<string, unknown> = {}) {
  return {
    id: 'acct_2',
    object: 'v2.core.account',
    requirements: { entries, summary: null },
    configuration: {
      merchant: card ? { capabilities: { card_payments: { status: card } } } : null,
      recipient: transfers ? { capabilities: { stripe_balance: { stripe_transfers: { status: transfers } } } } : null,
    },
    ...account,
  } as unknown as StripeAccountLike
}

const entry = (from: 'user' | 'stripe', status: string, description = 'individual.id_number') =>
  ({ awaiting_action_from: from, description, minimum_deadline: { status } })

describe('getStripeAccountState, v1', () => {
  const closed = { charges_enabled: false, payouts_enabled: false }

  it.each([
    ['deleted', { id: 'acct_1', object: 'account', deleted: true } as StripeAccountLike, 'rejected'],
    ['rejected by Stripe', v1({ ...closed, requirements: { disabled_reason: 'rejected.fraud' } }), 'rejected'],
    ['finished', v1(), 'verified'],
    ['only transfers', v1({ charges_enabled: false, capabilities: { transfers: 'active' } }), 'verified'],
    ['due later', v1({ requirements: { currently_due: ['external_account'], current_deadline: SOON } }), 'verified'],
    ['past due', v1({ requirements: { past_due: ['external_account'] } }), 'restricted'],
    ['card payments requested, but not active', v1({ charges_enabled: false, capabilities: { card_payments: 'inactive', transfers: 'active' } }), 'restricted'],
    ['no payouts', v1({ payouts_enabled: false }), 'restricted'],
    ['Stripe checks the data', v1({ ...closed, requirements: { disabled_reason: 'requirements.pending_verification' } }), 'pending'],
    ['under review', v1({ ...closed, requirements: { disabled_reason: 'under_review' } }), 'pending'],
    ['Stripe checks, but something is due', v1({ ...closed, requirements: { disabled_reason: 'requirements.pending_verification', currently_due: ['tos_acceptance.date'] } }), 'restricted'],
    ['before onboarding', v1({ ...closed, capabilities: {}, requirements: { disabled_reason: 'requirements.past_due', currently_due: ['tos_acceptance.date'] } }), 'restricted'],
  ])('%s', (_name, account, status) => {
    expect(getStripeAccountState(account).status).toBe(status)
  })

  it('lists what is due once, and the deadline', () => {
    const account = v1({ requirements: { past_due: ['a'], currently_due: ['a', 'b'], current_deadline: SOON } })

    expect(getStripeAccountState(account)).toEqual({ status: 'restricted', requirements: ['a', 'b'], deadline: new Date(SOON * 1000) })
  })
})

describe('getStripeAccountState, v2', () => {
  it.each([
    ['closed', v2({ closed: true, requirements: null, configuration: null }), 'rejected'],
    ['rejected', v2({ rejection: { reason: 'fraud' }, card: 'active' }), 'rejected'],
    ['a rejected capability', v2({ card: 'active', transfers: 'rejected' }), 'rejected'],
    ['all active', v2({ card: 'active', transfers: 'active' }), 'verified'],
    ['only the recipient, active', v2({ transfers: 'active', entries: [entry('user', 'currently_due')] }), 'verified'],
    ['active, but past due', v2({ card: 'active', entries: [entry('user', 'past_due')] }), 'restricted'],
    ['a pending capability', v2({ card: 'active', transfers: 'pending', entries: [entry('user', 'eventually_due')] }), 'pending'],
    ['Stripe has to act', v2({ card: 'restricted', entries: [entry('stripe', 'currently_due')] }), 'pending'],
    ['pending, but something is due', v2({ card: 'pending', entries: [entry('user', 'currently_due')] }), 'restricted'],
    ['a restricted capability', v2({ card: 'restricted', transfers: 'active' }), 'restricted'],
    ['a configuration without a capability', v2({ configuration: { merchant: { capabilities: null }, recipient: null } }), 'restricted'],
  ])('%s', (_name, account, status) => {
    expect(getStripeAccountState(account).status).toBe(status)
  })

  it('lists what the user has to do now, and the deadline', () => {
    const account = v2({
      card: 'restricted',
      requirements: {
        entries: [entry('user', 'past_due', 'a'), entry('user', 'currently_due', 'b'), entry('user', 'eventually_due', 'c'), entry('stripe', 'past_due', 'd')],
        summary: { minimum_deadline: { time: '2027-01-15T08:00:00.000Z' } },
      },
    })

    expect(getStripeAccountState(account)).toEqual({ status: 'restricted', requirements: ['a', 'b'], deadline: new Date(SOON * 1000) })
  })

  it.each([
    ['requirements', v2({ card: 'active', requirements: null })],
    ['both configurations', v2({ configuration: { merchant: null, recipient: null } })],
    ['everything, like after fetchRelatedObject()', v2({ requirements: null, configuration: null })],
  ])('throws without %s', (_name, account) => {
    expect(() => getStripeAccountState(account)).toThrow(expect.objectContaining({ code: 'NUXT_STRIPE_E022' }))
  })
})
