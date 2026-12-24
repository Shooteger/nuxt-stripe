import type Stripe from 'stripe'
import type { StripeRequestEvent } from '../types'
import type { ServerAdapter } from './adapter'

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^acct_\w+$/.test(value)
}

/** The client of the platform account, one per process for each key and options */
export function platformClient(_adapter: ServerAdapter, _event?: StripeRequestEvent): Stripe {
  throw new Error('not implemented')
}

/** A client that can only send requests for `account` */
export function accountClient(_adapter: ServerAdapter, _event: StripeRequestEvent | undefined, _account: string): Stripe {
  throw new Error('not implemented')
}
