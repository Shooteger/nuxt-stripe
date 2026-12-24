import type Stripe from 'stripe'
import type { StripeAccountScope } from '../../types'

/** The Stripe client outside of a request: plugins, tasks, queues */
export function createServerStripe(): Stripe
// Not one signature with an optional scope: `undefined` has to be a type error
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function createServerStripe(scope: StripeAccountScope): Stripe
export function createServerStripe(..._scope: [StripeAccountScope?]): Stripe {
  throw new Error('not implemented')
}
