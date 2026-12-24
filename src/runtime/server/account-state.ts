import type { StripeAccountLike, StripeAccountState } from '../types'

/** What a connected account can do, for v1 and v2 accounts */
export function getStripeAccountState(_account: StripeAccountLike): StripeAccountState {
  throw new Error('not implemented')
}
