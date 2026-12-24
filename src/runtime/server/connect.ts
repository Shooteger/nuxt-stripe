import type Stripe from 'stripe'
import type { StripeRequestEvent } from '../types'
import type { ServerAdapter } from './adapter'

export interface StripeOnboardingLinkOptions {
  /** From the record of the signed-in user, never from the request */
  account: string
  returnUrl: string
  refreshUrl: string
  collectionOptions?: Stripe.AccountLinkCreateParams['collection_options']
}

type Components = Stripe.AccountSessionCreateParams['components']

export interface StripeAccountSessionOptions<E = StripeRequestEvent> {
  /** Returns the account of the signed-in user, or throws an error made by `createError` */
  authorize: (event: E) => string | Promise<string>
  components: Components | ((event: E, account: string) => Components | Promise<Components>)
}

export function onboardingLink(
  _adapter: ServerAdapter,
  _event: StripeRequestEvent,
  _options: StripeOnboardingLinkOptions,
): Promise<{ url: string, expiresAt: Date }> {
  throw new Error('not implemented')
}

export function handleStripeAccountSession<E extends StripeRequestEvent>(
  _adapter: ServerAdapter<E>,
  _options: StripeAccountSessionOptions<E>,
  _event: E,
): Promise<Response> {
  throw new Error('not implemented')
}
