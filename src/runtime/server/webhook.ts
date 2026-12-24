import type { StripeRequestEvent, StripeWebhookOptions } from '../types'
import type { ServerAdapter } from './adapter'

export function handleStripeWebhook<E extends StripeRequestEvent>(
  _adapter: ServerAdapter<E>,
  _options: StripeWebhookOptions<E>,
  _event: E,
): Promise<Response> {
  throw new Error('not implemented')
}

/** Throw the result in a webhook handler: Stripe gets a 409 and delivers the event again later */
export function retryLater(_reason?: string): Error {
  throw new Error('not implemented')
}
