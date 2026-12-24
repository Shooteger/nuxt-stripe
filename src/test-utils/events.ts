import type { StripeWebhookEvent, StripeWebhookEventType } from '../runtime/types'

export interface MockStripeEventOptions {
  account?: string
  /** Merged into `data.object`. For thin events this is `related_object` */
  object?: Record<string, unknown>
  id?: string
  livemode?: boolean
  /** Snapshot events only, becomes `data.previous_attributes` */
  previousAttributes?: Record<string, unknown>
}

/** An event with the envelope of a real one. `data.object` only has an id, a type and your fields */
export function mockStripeEvent<T extends StripeWebhookEventType>(_type: T, _options?: MockStripeEventOptions): StripeWebhookEvent<T> {
  throw new Error('not implemented')
}
