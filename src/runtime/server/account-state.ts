import type Stripe from 'stripe'
import { NuxtStripeError } from '../errors'
import type { StripeAccountLike, StripeAccountState, StripeV2AccountLike } from '../types'

function v1State(account: Stripe.Account | Stripe.DeletedAccount): StripeAccountState {
  if ('deleted' in account && account.deleted) return { status: 'rejected', requirements: [], deadline: null }

  const { payouts_enabled, charges_enabled, capabilities, requirements } = account as Stripe.Account
  const reason = requirements?.disabled_reason
  const pastDue = requirements?.past_due ?? []
  const due = [...new Set([...pastDue, ...requirements?.currently_due ?? []])]
  // Accounts that only receive transfers never request card payments
  const canEarn = charges_enabled || (capabilities?.card_payments === undefined && capabilities?.transfers === 'active')

  let status: StripeAccountState['status'] = 'restricted'
  if (reason?.startsWith('rejected.')) status = 'rejected'
  else if (payouts_enabled && canEarn && !reason && !pastDue.length) status = 'verified'
  else if ((reason === 'requirements.pending_verification' || reason === 'under_review') && !due.length) status = 'pending'

  const deadline = requirements?.current_deadline
  return { status, requirements: due, deadline: deadline ? new Date(deadline * 1000) : null }
}

function v2State({ id, closed, rejection, requirements, configuration }: StripeV2AccountLike): StripeAccountState {
  const { merchant, recipient } = configuration ?? {}
  const isFinal = Boolean(closed || rejection)
  // Stripe answers `null` for everything that was not in `include`. A finished account would look open
  if (!isFinal && (!requirements || (!merchant && !recipient))) {
    throw new NuxtStripeError('NUXT_STRIPE_E022', { account: id })
  }

  const entries = requirements?.entries ?? []
  const due = entries.filter(entry => entry.awaiting_action_from === 'user' && ['past_due', 'currently_due'].includes(entry.minimum_deadline.status))
  const isPastDue = entries.some(entry => entry.minimum_deadline.status === 'past_due')
  const capabilities = [
    merchant?.capabilities?.card_payments?.status,
    recipient?.capabilities?.stripe_balance?.stripe_transfers?.status,
  ].filter(status => status !== undefined)

  let status: StripeAccountState['status'] = 'restricted'
  if (isFinal || capabilities.includes('rejected')) status = 'rejected'
  else if (capabilities.length && capabilities.every(capability => capability === 'active') && !isPastDue) status = 'verified'
  else if (!due.length && (capabilities.includes('pending') || entries.some(entry => entry.awaiting_action_from === 'stripe'))) status = 'pending'

  const deadline = requirements?.summary?.minimum_deadline?.time
  return { status, requirements: [...new Set(due.map(entry => entry.description))], deadline: deadline ? new Date(deadline) : null }
}

/**
 * What a connected account can do, for v1 and v2 accounts:
 * - `pending`: Stripe checks the account, there is nothing to do
 * - `verified`: it can work. It can still have open `requirements` with a `deadline`
 * - `restricted`: the account holder has to act, create an onboarding link. Also before the first onboarding
 * - `rejected`: final
 *
 * A v2 account has to be read with `include: ['requirements', 'configuration.merchant', 'configuration.recipient']`.
 */
export function getStripeAccountState(account: StripeAccountLike): StripeAccountState {
  return account.object === 'v2.core.account' ? v2State(account) : v1State(account)
}
