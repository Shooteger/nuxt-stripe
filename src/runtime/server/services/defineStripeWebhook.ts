import type { NuxtRequestEvent, RequestEvent } from 'nuxt/schema'
import { defineEventHandler } from 'nuxt/server'
import type { EventHandler } from 'nuxt/server'
import type { StripeWebhookOptions } from '../../types'
import { handleStripeWebhook } from '../webhook'
import { adapter } from './adapter'

export { retryLater } from '../webhook'

/** A route that verifies the signature of a Stripe webhook and calls the handler of its event type */
export function defineStripeWebhook(options: StripeWebhookOptions<NuxtRequestEvent>): EventHandler<Promise<Response>> {
  return defineEventHandler(event => handleStripeWebhook(adapter, options as unknown as StripeWebhookOptions<RequestEvent>, event))
}
