import type Stripe from 'stripe'
import type { StripeAccountScope } from '../../types'
import { scopedClient } from '../client'
import { adapter } from './adapter'

/**
 * The Stripe client outside of a request (plugins, tasks, queues). In a route use `useServerStripe(event)`.
 * Call it inside of a function, at the top level of a file the server is not ready yet.
 */
export function createServerStripe(): Stripe
// Not one signature with an optional scope: `undefined` has to be a type error
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function createServerStripe(scope: StripeAccountScope): Stripe
export function createServerStripe(...scope: [StripeAccountScope?]): Stripe {
  return scopedClient(adapter, undefined, scope)
}
