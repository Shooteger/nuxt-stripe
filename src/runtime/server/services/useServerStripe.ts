import type Stripe from 'stripe'
import type { StripeAccountScope, StripeRequestEvent } from '../../types'
import { requestClient } from '../client'
import { adapter } from './adapter'

/**
 * The Stripe client of a request.
 *
 * - `useServerStripe(event)`: the platform account. One client per process, do not add listeners to it
 * - `useServerStripe(event, { stripeAccount })`: only that connected account. Requests that name
 *   another account are blocked. An account that is `undefined` or empty throws NUXT_STRIPE_E004
 */
export function useServerStripe(event: StripeRequestEvent): Stripe
// Not one signature with an optional scope: `undefined` has to be a type error
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function useServerStripe(event: StripeRequestEvent, scope: StripeAccountScope): Stripe
export function useServerStripe(event: StripeRequestEvent, ...scope: [StripeAccountScope?]): Stripe {
  return requestClient(adapter, event, scope)
}
