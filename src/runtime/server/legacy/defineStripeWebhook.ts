import { defineEventHandler } from 'h3'
import type { EventHandler, EventHandlerRequest, H3Event } from 'h3'
import type { StripeWebhookOptions } from '../../types'
import { handleStripeWebhook } from '../webhook'
import { adapter } from './adapter'

export { retryLater } from '../webhook'

/** A route that verifies the signature of a Stripe webhook and calls the handler of its event type */
export function defineStripeWebhook(options: StripeWebhookOptions<H3Event>): EventHandler<EventHandlerRequest, Promise<Response>> {
  return defineEventHandler(event => handleStripeWebhook(adapter, options, event))
}
