import type { StripeWebhookEvent } from '../types'

/** `unresolved`: the event belongs to an account that cannot be read, with the reason for the log */
export function webhookAccount(_event: StripeWebhookEvent): { account: string } | { none: true } | { unresolved: string } {
  throw new Error('not implemented')
}
