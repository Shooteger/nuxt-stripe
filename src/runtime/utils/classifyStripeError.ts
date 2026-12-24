import type { StripeErrorInfo } from '../types'

/** Tells what to do with an error of Stripe or of this module, with a text that is safe to show */
export function classifyStripeError(_error: unknown): StripeErrorInfo {
  throw new Error('not implemented')
}
